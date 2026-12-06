import { getPricingKrwPerUsd } from '../../common/utils/product-pricing.util';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  QueryFailedError,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { Product, ProductStatus } from './entities/product.entity';
import { Category } from './entities/category.entity';
import { Review } from '../reviews/entities/review.entity';
import { ExternalReview } from '../reviews/entities/external-review.entity';
import { AttributeType } from './entities/attribute-type.entity';
import { QueryProductsDto, ProductSort } from './dto/query-products.dto';
import { CacheService } from '../cache/cache.service';
import { applyLocale } from '../../common/utils/locale.util';
import { paginate } from '../../common/utils/pagination.util';
import {
  getProductBulkCacheKey,
  getProductDetailCacheKey,
  getProductListCacheKey,
} from './product-cache.util';

const CACHE_TTL_LIST = 300;
const CACHE_TTL_DETAIL = 600;


@Injectable()
export class ProductQueryService {
  private readonly logger = new Logger(ProductQueryService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @InjectRepository(Review)
    private readonly reviewRepository: Repository<Review>,
    @InjectRepository(ExternalReview)
    private readonly externalReviewRepository: Repository<ExternalReview>,
    @InjectRepository(AttributeType)
    private readonly attributeTypeRepository: Repository<AttributeType>,
    private readonly cacheService: CacheService,
  ) {}

  async findAll(
    query: QueryProductsDto,
    isAdmin = false,
  ): Promise<{
    items: (Product & { rating: number; reviewCount: number })[];
    total: number;
    page: number;
    limit: number;
  }> {
    const { page = 1, limit = 20, sort = ProductSort.LATEST, q, status, locale } =
      query;
    const cacheKey = getProductListCacheKey(query, isAdmin);
    const cached = await this.cacheService.get<{
      items: (Product & { rating: number; reviewCount: number })[];
      total: number;
      page: number;
      limit: number;
    }>(cacheKey);

    if (cached) {
      if (isAdmin) return cached;
      const normalizedLocale = this.normalizeLocale(locale);
      const items = this.filterVisibleForPublic(cached.items, false, normalizedLocale).map((product) =>
        this.toCatalogProduct(this.applyLocale(product, normalizedLocale)),
      ) as (Product & { rating: number; reviewCount: number })[];
      if (items.length === cached.items.length) {
        return { ...cached, items };
      }
    }

    if (
      query.price_min !== undefined &&
      query.price_max !== undefined &&
      query.price_min > query.price_max
    ) {
      throw new BadRequestException('price_min은 price_max보다 클 수 없습니다.');
    }

    const { categoryIds, attrTypeIdMap } = await this.preResolveFilterData(query);

    const qb = this.buildBaseQueryBuilder(
      isAdmin,
      status as ProductStatus | undefined,
      locale,
    );

    if (q) {
      if (q.length >= 2) {
        qb.andWhere('MATCH(product.name) AGAINST(:q IN BOOLEAN MODE)', { q });
      } else {
        qb.andWhere('product.name LIKE :q', { q: `%${q}%` });
      }
    }

    this.applyFiltersAndSort(qb, query, categoryIds, attrTypeIdMap, isAdmin ? undefined : locale);

    try {
      return await this.executeFindAll(qb, page, limit, sort, locale, cacheKey, isAdmin);
    } catch (err) {
      if (
        err instanceof QueryFailedError &&
        q &&
        q.length >= 2 &&
        (err as QueryFailedError & { errno?: number }).errno === 1191
      ) {
        this.logger.warn('FULLTEXT index missing — falling back to LIKE search');
        return this.executeFindAllWithLikeFallback(
          query,
          isAdmin,
          page,
          limit,
          sort,
          categoryIds,
          attrTypeIdMap,
          locale,
          cacheKey,
        );
      }
      throw err;
    }
  }

  async findOne(id: number, isAdmin = false, locale?: string): Promise<Product & { rating: number; reviewCount: number }> {
    const normalizedLocale = this.normalizeLocale(locale);
    const cacheKey = getProductDetailCacheKey(id, isAdmin, normalizedLocale);
    const cached = await this.cacheService.get<Product & { rating: number; reviewCount: number }>(cacheKey);

    if (cached) {
      if (
        !isAdmin &&
        (cached.status === ProductStatus.DRAFT ||
          cached.status === ProductStatus.HIDDEN ||
          cached.category?.isActive === false ||
          !this.isVisibleInLocale(cached, normalizedLocale))
      ) {
        throw new NotFoundException('상품을 찾을 수 없습니다.');
      }
      return this.applyLocale(cached, normalizedLocale) as Product & { rating: number; reviewCount: number };
    }

    const product = await this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.options', 'option')
      .leftJoinAndSelect('product.images', 'image')
      .leftJoinAndSelect('product.detailImages', 'detailImage')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.attributes', 'attribute')
      .leftJoinAndSelect('attribute.attributeType', 'attributeType')
      .where('product.id = :id', { id })
      .orderBy('image.sortOrder', 'ASC')
      .addOrderBy('image.id', 'ASC')
      .addOrderBy('detailImage.sortOrder', 'ASC')
      .addOrderBy('detailImage.id', 'ASC')
      .addOrderBy('option.sortOrder', 'ASC')
      .addOrderBy('option.id', 'ASC')
      .addOrderBy('attribute.sortOrder', 'ASC')
      .addOrderBy('attribute.id', 'ASC')
      .getOne();

    if (!product) {
      throw new NotFoundException('상품을 찾을 수 없습니다.');
    }

    if (
      !isAdmin &&
      (product.status === ProductStatus.DRAFT ||
        product.status === ProductStatus.HIDDEN ||
        product.category?.isActive === false ||
        !this.isVisibleInLocale(product, normalizedLocale))
    ) {
      throw new NotFoundException('상품을 찾을 수 없습니다.');
    }

    void this.productRepository.increment({ id }, 'viewCount', 1).catch((err: Error) =>
      this.logger.warn(`view_count increment failed: ${err.message}`),
    );

    const localized = this.applyLocale(product, normalizedLocale);
    const statsMap = await this.getReviewStats([id]);
    const itemsWithStats = this.applyReviewStats([localized], statsMap);
    await this.cacheService.set(cacheKey, itemsWithStats[0], CACHE_TTL_DETAIL);
    return itemsWithStats[0];
  }

  async findBulk(
    ids: number[],
    isAdmin = false,
    locale?: string,
  ): Promise<(Product & { rating: number; reviewCount: number })[]> {
    if (!ids || ids.length === 0) {
      return [];
    }

    const normalizedLocale = this.normalizeLocale(locale);
    const cacheKey = getProductBulkCacheKey(ids, isAdmin, normalizedLocale);
    const cached = await this.cacheService.get<
      (Product & { rating: number; reviewCount: number })[]
    >(cacheKey);

    if (cached) {
      const visible = this.filterVisibleForPublic(cached, isAdmin, normalizedLocale);
      return visible.map((product) =>
        this.serializeBulkProduct(product, normalizedLocale, isAdmin),
      ) as (Product & { rating: number; reviewCount: number })[];
    }

    const products = await this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.options', 'option')
      .leftJoinAndSelect('product.images', 'image')
      .leftJoinAndSelect('product.attributes', 'attribute')
      .leftJoinAndSelect('attribute.attributeType', 'attributeType')
      .where('product.id IN (:...ids)', { ids })
      .getMany();

    const filtered = isAdmin
      ? products
      : products.filter((product) =>
          product.status === ProductStatus.ACTIVE &&
          (product.category == null || product.category.isActive) &&
          this.isVisibleInLocale(product, normalizedLocale),
        );

    const localizedItems = filtered.map((product) =>
      this.serializeBulkProduct(product, normalizedLocale, isAdmin),
    );
    const statsMap = await this.getReviewStats(
      localizedItems.map((product) => Number(product.id)),
    );
    const itemsWithStats = this.applyReviewStats(localizedItems, statsMap);

    await this.cacheService.set(cacheKey, itemsWithStats, CACHE_TTL_DETAIL);
    return itemsWithStats;
  }

  async autocomplete(q: string, locale?: string): Promise<{ id: number; name: string; slug: string }[]> {
    const normalizedLocale = this.normalizeLocale(locale);
    if (!q || q.length < 2) {
      return [];
    }

    const results = await this.productRepository
      .createQueryBuilder('p')
      .select(['p.id', 'p.name', 'p.slug'])
      .leftJoin('p.category', 'category')
      .where('p.name LIKE :q', { q: `${q}%` })
      .andWhere('p.status = :status', { status: ProductStatus.ACTIVE })
      .andWhere('(p.category_id IS NULL OR category.is_active = :categoryActive)', {
        categoryActive: true,
      })
      .andWhere(
        normalizedLocale === 'en' ? 'p.is_visible_en = :localeVisible' : 'p.is_visible_ko = :localeVisible',
        { localeVisible: true },
      )
      .limit(10)
      .getMany();

    return results.map((product) => ({
      id: product.id,
      name: product.name,
      slug: product.slug,
    }));
  }

  private async getReviewStats(
    productIds: number[],
  ): Promise<Map<number, { rating: number; reviewCount: number }>> {
    if (!productIds.length) {
      return new Map();
    }

    const [internalStats, externalStats] = await Promise.all([
      this.reviewRepository
        .createQueryBuilder('review')
        .select('review.product_id', 'productId')
        .addSelect('AVG(review.rating)', 'avgRating')
        .addSelect('COUNT(review.id)', 'reviewCount')
        .where('review.product_id IN (:...productIds)', { productIds })
        .andWhere('review.is_visible = :visible', { visible: true })
        .groupBy('review.product_id')
        .getRawMany<{ productId: string; avgRating: string; reviewCount: string }>(),
      this.externalReviewRepository
        .createQueryBuilder('externalReview')
        .select('externalReview.product_id', 'productId')
        .addSelect('AVG(externalReview.rating)', 'avgRating')
        .addSelect('COUNT(externalReview.id)', 'reviewCount')
        .where('externalReview.product_id IN (:...productIds)', { productIds })
        .andWhere('externalReview.is_visible = :visible', { visible: true })
        .groupBy('externalReview.product_id')
        .getRawMany<{ productId: string; avgRating: string; reviewCount: string }>(),
    ]);

    const aggregates = new Map<number, { ratingSum: number; reviewCount: number }>();
    for (const row of [...internalStats, ...externalStats]) {
      const productId = parseInt(row.productId, 10);
      const reviewCount = parseInt(row.reviewCount, 10);
      const avgRating = row.avgRating ? parseFloat(row.avgRating) : 0;
      const current = aggregates.get(productId) ?? { ratingSum: 0, reviewCount: 0 };
      current.ratingSum += avgRating * reviewCount;
      current.reviewCount += reviewCount;
      aggregates.set(productId, current);
    }

    const map = new Map<number, { rating: number; reviewCount: number }>();
    for (const [productId, stats] of aggregates) {
      map.set(productId, {
        rating: stats.reviewCount ? parseFloat((stats.ratingSum / stats.reviewCount).toFixed(1)) : 0,
        reviewCount: stats.reviewCount,
      });
    }
    return map;
  }

  private filterVisibleForPublic<T extends { status: ProductStatus }>(
    items: T[],
    isAdmin: boolean,
    locale?: string,
  ): T[] {
    return isAdmin
      ? items
      : items.filter((product) =>
          product.status === ProductStatus.ACTIVE &&
          (!('category' in product) ||
            product.category == null ||
            (product.category as Category).isActive) &&
          this.isVisibleInLocale(product, locale),
        );
  }

  private applyReviewStats<T extends { id: number }>(
    items: T[],
    statsMap: Map<number, { rating: number; reviewCount: number }>,
  ): (T & { rating: number; reviewCount: number })[] {
    return items.map((item) => {
      const stats = statsMap.get(Number(item.id)) ?? { rating: 0, reviewCount: 0 };
      return { ...item, rating: stats.rating, reviewCount: stats.reviewCount };
    });
  }

  private applyLocale(product: Product, locale?: string): Product {
    const localized = applyLocale(product, locale, [
      'name',
      'description',
      'shortDescription',
    ]);
    if (locale && locale !== 'ko' && localized.category) {
      localized.category = applyLocale(localized.category, locale, ['name', 'description']);
    }
    localized.priceUsd = this.serializeOptionalDecimal(localized.priceUsd);
    localized.salePriceUsd = this.serializeOptionalDecimal(localized.salePriceUsd);
    if (locale === 'en') localized.pricingKrwPerUsd = getPricingKrwPerUsd();
    return localized;
  }

  private toCatalogProduct<T extends Product>(product: T): T {
    // Full HTML belongs to the detail endpoint; retain nullable fields for existing clients.
    return { ...product, description: null, descriptionEn: null, descriptionJa: null, descriptionZh: null };
  }

  private serializeBulkProduct(product: Product, locale: 'ko' | 'en', isAdmin: boolean): Product {
    const translated = this.applyLocale(product, locale);
    const localized = isAdmin ? translated : this.toCatalogProduct(translated);
    return {
      ...localized,
      id: this.serializePositiveId(localized.id),
      price: this.serializeRequiredDecimal(localized.price),
      salePrice: this.serializeOptionalDecimal(localized.salePrice),
      options: localized.options?.map((option) => ({
        ...applyLocale(option, locale, ['name', 'value']),
        id: this.serializePositiveId(option.id),
        priceAdjustment: this.serializeRequiredDecimal(option.priceAdjustment),
      })),
    };
  }

  private serializePositiveId(value: unknown): number {
    const serialized = Number(value);
    if (!Number.isSafeInteger(serialized) || serialized <= 0) {
      throw new Error('Invalid product identifier in bulk response');
    }
    return serialized;
  }

  private serializeRequiredDecimal(value: unknown): number {
    if (
      value === null
      || value === undefined
      || (typeof value === 'string' && value.trim() === '')
    ) {
      throw new Error('Invalid product price in bulk response');
    }
    const serialized = Number(value);
    if (!Number.isFinite(serialized)) {
      throw new Error('Invalid product price in bulk response');
    }
    return serialized;
  }

  private serializeOptionalDecimal(value: unknown): number | null {
    return value == null ? null : this.serializeRequiredDecimal(value);
  }

  private normalizeLocale(locale?: string): 'ko' | 'en' {
    return locale === 'en' ? 'en' : 'ko';
  }

  private isVisibleInLocale(product: Partial<Product>, locale?: string): boolean {
    return this.normalizeLocale(locale) === 'en'
      ? product.isVisibleEn !== false
      : product.isVisibleKo !== false;
  }

  private applyLocaleVisibilityFilter(qb: SelectQueryBuilder<Product>, locale?: string): void {
    if (this.normalizeLocale(locale) === 'en') {
      qb.andWhere('product.isVisibleEn = :localeVisible', { localeVisible: true });
      return;
    }
    qb.andWhere('product.isVisibleKo = :localeVisible', { localeVisible: true });
  }

  private async preResolveFilterData(query: QueryProductsDto): Promise<{
    categoryIds: number[] | undefined;
    attrTypeIdMap: Map<string, number>;
  }> {
    const { categoryId, attrs: attrsParam } = query;

    const categoryIds =
      categoryId !== undefined
        ? await this.resolveCategoryIds(categoryId)
        : undefined;

    const attrFilters = this.parseAttrsParam(attrsParam);
    const attrTypeIdMap =
      attrFilters.size > 0
        ? await this.resolveAttributeTypeIds(Array.from(attrFilters.keys()))
        : new Map<string, number>();

    return { categoryIds, attrTypeIdMap };
  }

  private buildBaseQueryBuilder(
    isAdmin: boolean,
    status?: ProductStatus,
    locale?: string,
  ): SelectQueryBuilder<Product> {
    const qb = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.category', 'category')
      .leftJoinAndSelect('product.images', 'image')
      .leftJoinAndSelect('product.attributes', 'attribute')
      .leftJoinAndSelect('attribute.attributeType', 'attributeType');

    if (!isAdmin) {
      qb
        .andWhere('product.status = :status', {
          status: ProductStatus.ACTIVE,
        })
        .andWhere('(product.category_id IS NULL OR category.is_active = :categoryActive)', {
          categoryActive: true,
        });
      this.applyLocaleVisibilityFilter(qb, locale);
      return qb;
    }

    if (status) {
      return qb.andWhere('product.status = :status', { status });
    }

    return qb;
  }

  private applyFiltersAndSort(
    qb: SelectQueryBuilder<Product>,
    query: QueryProductsDto,
    categoryIds: number[] | undefined,
    attrTypeIdMap: Map<string, number>,
    locale?: string,
  ): void {
    const { isFeatured, price_min, price_max, sort, attrs: attrsParam } = query;
    const priceExpression = locale === 'en'
      ? `CASE WHEN product.priceUsd IS NOT NULL THEN ROUND(COALESCE(product.salePriceUsd, product.priceUsd) * ${getPricingKrwPerUsd()}) ELSE COALESCE(product.salePrice, product.price) END`
      : 'product.price';

    if (categoryIds !== undefined) {
      qb.andWhere('product.categoryId IN (:...categoryIds)', { categoryIds });
    }

    if (query.isPreOrder !== undefined) {
      qb.andWhere('product.isPreOrder = :isPreOrder', { isPreOrder: query.isPreOrder });
    }

    if (isFeatured !== undefined) {
      qb.andWhere('product.isFeatured = :isFeatured', { isFeatured });
    }

    if (price_min !== undefined) {
      qb.andWhere(`${priceExpression} >= :priceMin`, { priceMin: price_min });
    }

    if (price_max !== undefined) {
      qb.andWhere(`${priceExpression} <= :priceMax`, { priceMax: price_max });
    }

    const attrFilters = this.parseAttrsParam(attrsParam);
    if (attrFilters.size > 0) {
      let attrIndex = 0;
      for (const [code, values] of attrFilters) {
        const typeId = attrTypeIdMap.get(code);
        if (typeId === undefined) {
          this.logger.warn(`Unknown product attribute filter code skipped: ${code}`);
          continue;
        }

        const alias = `pa_${attrIndex}`;
        qb.innerJoin(
          'product.attributes',
          alias,
          `${alias}.attributeTypeId = :typeId${attrIndex} AND ${alias}.value IN (:...attrValues${attrIndex})`,
          {
            [`typeId${attrIndex}`]: typeId,
            [`attrValues${attrIndex}`]: values,
          },
        );
        attrIndex++;
      }
    }

    this.applySortOrder(qb, sort ?? ProductSort.LATEST, priceExpression);
  }

  private applySortOrder(
    qb: SelectQueryBuilder<Product>,
    sort: ProductSort,
    priceExpression = 'product.price',
  ): void {
    const priceSortColumn = priceExpression === 'product.price' ? priceExpression : 'effective_price';
    if (priceSortColumn === 'effective_price' && [ProductSort.PRICE_ASC, ProductSort.PRICE_DESC].includes(sort)) {
      qb.addSelect(priceExpression, priceSortColumn);
    }
    switch (sort) {
      case ProductSort.PRICE_ASC:
        qb.orderBy(priceSortColumn, 'ASC');
        break;
      case ProductSort.PRICE_DESC:
        qb.orderBy(priceSortColumn, 'DESC');
        break;
      case ProductSort.POPULAR:
        qb.orderBy('product.viewCount', 'DESC');
        break;
      case ProductSort.REVIEW_COUNT:
        qb.orderBy('product.reviewCount', 'DESC')
          .addOrderBy('product.createdAt', 'DESC');
        break;
      case ProductSort.RATING:
        qb.orderBy('product.avgRating', 'DESC')
          .addOrderBy('product.reviewCount', 'DESC')
          .addOrderBy('product.createdAt', 'DESC');
        break;
      default:
        qb.orderBy('product.createdAt', 'DESC');
    }
  }

  private async executeFindAll(
    qb: SelectQueryBuilder<Product>,
    page: number,
    limit: number,
    sort: ProductSort,
    locale?: string,
    cacheKey?: string,
    isAdmin = false,
  ) {
    const paged = await paginate(qb, { page, limit });
    const localizedItems = paged.items.map((product) =>
      isAdmin ? this.applyLocale(product, locale) : this.toCatalogProduct(this.applyLocale(product, locale)),
    );
    const statsMap = await this.getReviewStats(
      localizedItems.map((product) => Number(product.id)),
    );
    const itemsWithStats = this.applyReviewStats(localizedItems, statsMap);

    const result = { ...paged, items: itemsWithStats };
    if (cacheKey) {
      await this.cacheService.set(cacheKey, result, CACHE_TTL_LIST);
    }
    return result;
  }

  private async executeFindAllWithLikeFallback(
    query: QueryProductsDto,
    isAdmin: boolean,
    page: number,
    limit: number,
    sort: ProductSort,
    categoryIds: number[] | undefined,
    attrTypeIdMap: Map<string, number>,
    locale?: string,
    cacheKey?: string,
  ) {
    const { status, q } = query;

    const likeQb = this.buildBaseQueryBuilder(
      isAdmin,
      status as ProductStatus | undefined,
      locale,
    );

    if (q) {
      likeQb.andWhere('product.name LIKE :q', { q: `%${q}%` });
    }

    this.applyFiltersAndSort(likeQb, query, categoryIds, attrTypeIdMap, isAdmin ? undefined : locale);

    return this.executeFindAll(likeQb, page, limit, sort, locale, cacheKey, isAdmin);
  }

  private async resolveCategoryIds(categoryId: number): Promise<number[]> {
    const categories = await this.categoryRepository.find({ select: ['id', 'parentId'] });
    const childrenByParent = new Map<number, number[]>();
    for (const { id, parentId } of categories) {
      if (parentId == null) continue;
      const parent = Number(parentId);
      const children = childrenByParent.get(parent);
      if (children) children.push(Number(id));
      else childrenByParent.set(parent, [Number(id)]);
    }

    // Set iteration visits newly added descendants once, even for a malformed cycle.
    const ids = new Set([categoryId]);
    for (const id of ids) {
      for (const childId of childrenByParent.get(id) ?? []) ids.add(childId);
    }
    return [...ids];
  }

  private parseAttrsParam(attrs?: string): Map<string, string[]> {
    const result = new Map<string, string[]>();
    if (!attrs) {
      return result;
    }

    const pairs = attrs.split(',');
    for (const pair of pairs) {
      const [code, value] = pair.split(':');
      if (code && value) {
        const normalizedCode = code.trim();
        const normalizedValue = decodeURIComponent(value.trim());
        result.set(normalizedCode, [normalizedValue]);
      }
    }
    return result;
  }

  private async resolveAttributeTypeIds(codes: string[]): Promise<Map<string, number>> {
    if (!codes.length) {
      return new Map();
    }

    const types = await this.attributeTypeRepository
      .createQueryBuilder('at')
      .where('at.code IN (:...codes)', { codes })
      .getMany();

    const map = new Map<string, number>();
    for (const type of types) {
      map.set(type.code, type.id);
    }
    return map;
  }
}
