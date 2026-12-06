import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { ObjectLiteral, Repository, SelectQueryBuilder } from 'typeorm';
import { ProductQueryService } from '../product-query.service';
import { Product, ProductStatus } from '../entities/product.entity';
import { Category } from '../entities/category.entity';
import { AttributeType } from '../entities/attribute-type.entity';
import { Review } from '../../reviews/entities/review.entity';
import { ExternalReview } from '../../reviews/entities/external-review.entity';
import { CacheService } from '../../cache/cache.service';
import { ProductSort } from '../dto/query-products.dto';

type RepoMock<T extends ObjectLiteral> = jest.Mocked<
  Pick<Repository<T>, 'find' | 'findOne' | 'createQueryBuilder' | 'increment'>
>;

function createRepoMock<T extends ObjectLiteral>(): RepoMock<T> {
  return {
    find: jest.fn(),
    findOne: jest.fn(),
    createQueryBuilder: jest.fn(),
    increment: jest.fn().mockResolvedValue(undefined),
  } as unknown as RepoMock<T>;
}

interface QueryBuilderMock {
  leftJoinAndSelect: jest.Mock;
  innerJoin: jest.Mock;
  where: jest.Mock;
  andWhere: jest.Mock;
  orderBy: jest.Mock;
  addOrderBy: jest.Mock;
  skip: jest.Mock;
  take: jest.Mock;
  select: jest.Mock;
  addSelect: jest.Mock;
  groupBy: jest.Mock;
  getMany: jest.Mock;
  getOne: jest.Mock;
  getManyAndCount: jest.Mock;
  getRawMany: jest.Mock;
  limit: jest.Mock;
}

function createQueryBuilderMock(): QueryBuilderMock {
  const qb = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([]),
    getOne: jest.fn(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    getRawMany: jest.fn().mockResolvedValue([]),
    limit: jest.fn().mockReturnThis(),
  };
  return qb;
}

describe('ProductQueryService', () => {
  let service: ProductQueryService;
  let productRepo: RepoMock<Product>;
  let categoryRepo: RepoMock<Category>;
  let reviewRepo: RepoMock<Review>;
  let externalReviewRepo: RepoMock<ExternalReview>;
  let attrTypeRepo: RepoMock<AttributeType>;
  let cacheService: { get: jest.Mock; set: jest.Mock; del: jest.Mock; delPattern: jest.Mock };
  let qb: QueryBuilderMock;
  let reviewQb: QueryBuilderMock;
  let externalReviewQb: QueryBuilderMock;

  beforeEach(async () => {
    productRepo = createRepoMock<Product>();
    categoryRepo = createRepoMock<Category>();
    reviewRepo = createRepoMock<Review>();
    externalReviewRepo = createRepoMock<ExternalReview>();
    attrTypeRepo = createRepoMock<AttributeType>();
    cacheService = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };

    qb = createQueryBuilderMock();
    reviewQb = createQueryBuilderMock();
    externalReviewQb = createQueryBuilderMock();

    productRepo.createQueryBuilder.mockReturnValue(qb as unknown as SelectQueryBuilder<Product>);
    reviewRepo.createQueryBuilder.mockReturnValue(
      reviewQb as unknown as SelectQueryBuilder<Review>,
    );
    externalReviewRepo.createQueryBuilder.mockReturnValue(
      externalReviewQb as unknown as SelectQueryBuilder<ExternalReview>,
    );
    categoryRepo.find.mockResolvedValue([]);
    attrTypeRepo.createQueryBuilder.mockReturnValue(
      qb as unknown as SelectQueryBuilder<AttributeType>,
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductQueryService,
        { provide: getRepositoryToken(Product), useValue: productRepo },
        { provide: getRepositoryToken(Category), useValue: categoryRepo },
        { provide: getRepositoryToken(Review), useValue: reviewRepo },
        { provide: getRepositoryToken(ExternalReview), useValue: externalReviewRepo },
        { provide: getRepositoryToken(AttributeType), useValue: attrTypeRepo },
        { provide: CacheService, useValue: cacheService },
      ],
    }).compile();

    service = module.get(ProductQueryService);
  });

  describe('public catalog payload', () => {
    const description = '<p>' + '상세 설명'.repeat(10000) + '</p>';
    const makeProduct = () => ({ id: 1, status: ProductStatus.ACTIVE, name: 'Tea', price: 10000,
      description, descriptionEn: description, descriptionJa: description, descriptionZh: description,
      shortDescription: 'Card summary', images: [{ url: '/tea.webp' }], options: [{ id: 2, priceAdjustment: 0 }] });

    it.each([false, true])('shrinks public lists on cached=%s without mutating source', async (cached) => {
      const product = makeProduct();
      if (cached) cacheService.get.mockResolvedValue({ items: [product], total: 1, page: 1, limit: 20 });
      else qb.getManyAndCount.mockResolvedValue([[product], 1]);
      const result = await service.findAll({});
      expect(result.items[0]).toMatchObject({ description: null, descriptionEn: null, descriptionJa: null, descriptionZh: null, shortDescription: 'Card summary', images: product.images });
      expect(JSON.stringify(result).length).toBeLessThan(JSON.stringify(product).length / 10);
      expect(product.description).toBe(description);
    });

    it.each([false, true])('shrinks public bulk on cached=%s while preserving cart fields', async (cached) => {
      const product = makeProduct();
      if (cached) cacheService.get.mockResolvedValue([product]);
      else qb.getMany.mockResolvedValue([product]);
      const result = await service.findBulk([1]);
      expect(result[0]).toMatchObject({ description: null, descriptionEn: null, descriptionJa: null, descriptionZh: null, price: 10000, options: product.options });
      expect(product.description).toBe(description);
    });

    it('preserves full descriptions in admin lists, bulk, and public detail', async () => {
      const product = makeProduct();
      qb.getManyAndCount.mockResolvedValue([[product], 1]);
      expect((await service.findAll({}, true)).items[0].description).toBe(description);
      qb.getOne.mockResolvedValue(product);
      expect((await service.findOne(1)).description).toBe(description);
      qb.getMany.mockResolvedValue([product]);
      expect((await service.findBulk([1], true))[0].description).toBe(description);
    });
  });

  describe('findAll - 캐시', () => {
    it('preserves the full result count on a warm paginated public list', async () => {
      cacheService.get.mockResolvedValue({
        items: [{ id: 1, status: ProductStatus.ACTIVE }], total: 101, page: 1, limit: 20,
      });
      expect((await service.findAll({ limit: 20 })).total).toBe(101);
    });
    it('cache hit 시 즉시 반환하고 DB 조회를 건너뛴다', async () => {
      const cached = { items: [], total: 0, page: 1, limit: 20 };
      cacheService.get.mockResolvedValue(cached);

      const result = await service.findAll({});

      expect(result).toEqual(cached);
      expect(productRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('비관리자 cache hit 도 현재 locale 숨김 상품을 제외한다', async () => {
      cacheService.get.mockResolvedValue({
        items: [
          { id: 1, status: ProductStatus.ACTIVE, isVisibleEn: true } as Product,
          { id: 2, status: ProductStatus.ACTIVE, isVisibleEn: false } as Product,
          { id: 3, status: ProductStatus.HIDDEN, isVisibleEn: true } as Product,
        ],
        total: 3,
        page: 1,
        limit: 20,
      });
      qb.getManyAndCount.mockResolvedValue([[{ id: 1, status: ProductStatus.ACTIVE, isVisibleEn: true }], 101]);

      const result = await service.findAll({ locale: 'en' }, false);

      expect(result.items.map((item) => item.id)).toEqual([1]);
      expect(result.total).toBe(101);
      expect(productRepo.createQueryBuilder).toHaveBeenCalled();
    });
  });

  it('includes gallery images in product lists for hover previews', async () => {
    const images = [
      { id: 1, url: '/first.jpg', sortOrder: 0, isThumbnail: true },
      { id: 2, url: '/second.jpg', sortOrder: 1, isThumbnail: false },
    ];
    qb.getManyAndCount.mockResolvedValue([[{ id: 1, status: ProductStatus.ACTIVE, images }], 1]);
    reviewQb.getRawMany.mockResolvedValue([]);
    const result = await service.findAll({});
    expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('product.images', 'image');
    expect(result.items[0].images).toEqual(images);
  });

  describe('findAll - 가격 필터', () => {
    it('price_min > price_max 면 BadRequestException', async () => {
      await expect(service.findAll({ price_min: 50000, price_max: 10000 })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('price_min/price_max 가 정상이면 andWhere 호출', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);
      reviewQb.getRawMany.mockResolvedValue([]);

      await service.findAll({ price_min: 1000, price_max: 5000 });

      expect(qb.andWhere).toHaveBeenCalledWith('product.price >= :priceMin', { priceMin: 1000 });
      expect(qb.andWhere).toHaveBeenCalledWith('product.price <= :priceMax', { priceMax: 5000 });
    });
  });

  describe('findAll - 검색', () => {
    it('q 길이 >= 2 → MATCH AGAINST FULLTEXT 사용', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ q: '보이차' });

      expect(qb.andWhere).toHaveBeenCalledWith('MATCH(product.name) AGAINST(:q IN BOOLEAN MODE)', {
        q: '보이차',
      });
    });

    it('q 길이 < 2 → LIKE 검색', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ q: '보' });

      expect(qb.andWhere).toHaveBeenCalledWith('product.name LIKE :q', { q: '%보%' });
    });
  });

  describe('findAll - 정렬', () => {
    it.each([
      [ProductSort.LATEST, 'product.createdAt', 'DESC'],
      [ProductSort.PRICE_ASC, 'product.price', 'ASC'],
      [ProductSort.PRICE_DESC, 'product.price', 'DESC'],
      [ProductSort.POPULAR, 'product.viewCount', 'DESC'],
      [ProductSort.REVIEW_COUNT, 'product.reviewCount', 'DESC'],
      [ProductSort.RATING, 'product.avgRating', 'DESC'],
    ])('sort=%s → orderBy(%s, %s)', async (sort, field, direction) => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ sort });

      expect(qb.orderBy).toHaveBeenCalledWith(field, direction);
    });
  });

  describe('findAll - 페이지네이션', () => {
    it('skip/take 가 page,limit 에 맞춰 호출된다', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ page: 3, limit: 10 });

      expect(qb.skip).toHaveBeenCalledWith(20); // (3-1)*10
      expect(qb.take).toHaveBeenCalledWith(10);
    });

    it('결과를 캐시에 저장한다', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({});

      expect(cacheService.set).toHaveBeenCalled();
    });
  });

  describe('findAll - 속성 relation', () => {
    it('상품 목록 응답에 product_attributes 와 attributeType 을 포함한다', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({});

      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('product.attributes', 'attribute');
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'attribute.attributeType',
        'attributeType',
      );
    });
  });

  describe('findAll - 카테고리 트리', () => {
    it('returns products under the root, including grandchildren but not a neighboring tree', async () => {
      categoryRepo.find.mockResolvedValue([
        { id: 1, parentId: null }, { id: 111, parentId: 11 }, { id: 11, parentId: 1 },
        { id: 12, parentId: 1 }, { id: 2, parentId: null }, { id: 21, parentId: 2 },
      ] as Category[]);
      const products = [1, 11, 111, 21].map((categoryId) => ({ id: categoryId, categoryId }));
      qb.getManyAndCount.mockImplementation(() => {
        const [, { categoryIds }] = qb.andWhere.mock.calls.find(([clause]) =>
          clause === 'product.categoryId IN (:...categoryIds)',
        )!;
        const items = products.filter((product) => categoryIds.includes(product.categoryId));
        return [items, items.length];
      });

      const result = await service.findAll({ categoryId: 1, locale: 'en' });

      expect(result.items.map((product) => product.id)).toEqual([1, 11, 111]);
      expect(result.total).toBe(3);
      expect(categoryRepo.find).toHaveBeenCalledTimes(1);
      expect(categoryRepo.find).toHaveBeenCalledWith({ select: ['id', 'parentId'] });
      expect(qb.andWhere).toHaveBeenCalledWith('product.status = :status', { status: ProductStatus.ACTIVE });
      expect(qb.andWhere).toHaveBeenCalledWith('(product.category_id IS NULL OR category.is_active = :categoryActive)', { categoryActive: true });
      expect(qb.andWhere).toHaveBeenCalledWith('product.isVisibleEn = :localeVisible', { localeVisible: true });
    });

    it('deduplicates a malformed cycle', async () => {
      categoryRepo.find.mockResolvedValue([{ id: 1, parentId: 2 }, { id: 2, parentId: 1 }] as Category[]);
      await service.findAll({ categoryId: 1 });
      expect(qb.andWhere).toHaveBeenCalledWith('product.categoryId IN (:...categoryIds)', {
        categoryIds: [1, 2],
      });
    });
  });

  describe('findAll - admin/공개 분기', () => {
    it('비관리자는 status=ACTIVE 강제', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ status: 'draft' }, false);

      expect(qb.andWhere).toHaveBeenCalledWith('product.status = :status', {
        status: ProductStatus.ACTIVE,
      });
    });

    it('관리자가 status 지정 시 그대로 적용', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ status: 'draft' }, true);

      expect(qb.andWhere).toHaveBeenCalledWith('product.status = :status', {
        status: 'draft',
      });
    });

    it('관리자가 status 없이 조회하면 전체 상태를 볼 수 있도록 status 조건을 추가하지 않음', async () => {
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, true);

      expect(qb.andWhere).not.toHaveBeenCalledWith('product.status = :status', expect.anything());
    });
  });

  describe('findAll - 속성 필터', () => {
    it('attrs 값으로 product_attributes inner join 조건을 적용한다', async () => {
      qb.getMany.mockResolvedValue([{ id: 1, code: 'clay_type' } as AttributeType]);
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ attrs: 'clay_type:zhuni' });

      expect(qb.innerJoin).toHaveBeenCalledWith(
        'product.attributes',
        'pa_0',
        'pa_0.attributeTypeId = :typeId0 AND pa_0.value IN (:...attrValues0)',
        { typeId0: 1, attrValues0: ['zhuni'] },
      );
    });

    it('한국어 attrs 라벨도 코드 하드코딩 없이 전달값 그대로 필터링한다', async () => {
      qb.getMany.mockResolvedValue([{ id: 1, code: 'clay_type' } as AttributeType]);
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ attrs: 'clay_type:주니' });

      expect(qb.innerJoin).toHaveBeenCalledWith(
        'product.attributes',
        'pa_0',
        'pa_0.attributeTypeId = :typeId0 AND pa_0.value IN (:...attrValues0)',
        { typeId0: 1, attrValues0: ['주니'] },
      );
    });

    it('존재하지 않는 attrs code 는 경고 로그를 남기고 필터를 건너뛴다', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      qb.getMany.mockResolvedValue([]);
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ attrs: 'missing_code:value' });

      expect(qb.innerJoin).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        'Unknown product attribute filter code skipped: missing_code',
      );
      warnSpy.mockRestore();
    });
  });

  describe('findOne', () => {
    it('loads product collections in saved display order with stable ID ties', async () => {
      qb.getOne.mockResolvedValue({ id: 1, status: ProductStatus.ACTIVE });
      await service.findOne(1, true);
      expect(qb.orderBy).toHaveBeenCalledWith('image.sortOrder', 'ASC');
      for (const field of ['image.id', 'detailImage.sortOrder', 'detailImage.id', 'option.sortOrder', 'option.id', 'attribute.sortOrder', 'attribute.id']) {
        expect(qb.addOrderBy).toHaveBeenCalledWith(field, 'ASC');
      }
    });

    it('없는 ID 조회 시 NotFoundException', async () => {
      qb.getOne.mockResolvedValue(null);

      await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
    });

    it('비관리자가 draft 상품 조회 시 NotFoundException', async () => {
      qb.getOne.mockResolvedValue({ id: 1, status: ProductStatus.DRAFT } as Product);

      await expect(service.findOne(1, false)).rejects.toThrow(NotFoundException);
    });

    it('비관리자가 hidden 상품 조회 시 NotFoundException', async () => {
      qb.getOne.mockResolvedValue({ id: 2, status: ProductStatus.HIDDEN } as Product);

      await expect(service.findOne(2, false)).rejects.toThrow(NotFoundException);
    });



    it('비관리자는 현재 locale에서 숨김 처리된 상품 상세를 조회할 수 없다', async () => {
      qb.getOne.mockResolvedValue({ id: 1, status: ProductStatus.ACTIVE, isVisibleEn: false } as Product);

      await expect(service.findOne(1, false, 'en')).rejects.toThrow(NotFoundException);
    });

    it('정상 조회 후 viewCount 증가는 fire-and-forget', async () => {
      qb.getOne.mockResolvedValue({ id: 1, status: ProductStatus.ACTIVE } as Product);
      reviewQb.getRawMany.mockResolvedValue([]);

      const result = await service.findOne(1);

      expect(result.id).toBe(1);
      expect(productRepo.increment).toHaveBeenCalledWith({ id: 1 }, 'viewCount', 1);
    });

    it('상품 상세 응답에 product_attributes 와 attributeType 을 포함한다', async () => {
      qb.getOne.mockResolvedValue({ id: 1, status: ProductStatus.ACTIVE } as Product);
      reviewQb.getRawMany.mockResolvedValue([]);

      await service.findOne(1);

      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('product.attributes', 'attribute');
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'attribute.attributeType',
        'attributeType',
      );
    });

    it('cache 에 저장되는지 확인', async () => {
      qb.getOne.mockResolvedValue({ id: 1, status: ProductStatus.ACTIVE } as Product);
      reviewQb.getRawMany.mockResolvedValue([]);

      await service.findOne(1);

      expect(cacheService.set).toHaveBeenCalled();
    });

    it('상품 상세 평점에 스마트스토어 리뷰를 함께 반영한다', async () => {
      qb.getOne.mockResolvedValue({ id: 1, status: ProductStatus.ACTIVE } as Product);
      reviewQb.getRawMany.mockResolvedValue([
        { productId: '1', avgRating: '4.0', reviewCount: '1' },
      ]);
      externalReviewQb.getRawMany.mockResolvedValue([
        { productId: '1', avgRating: '5.0', reviewCount: '1' },
      ]);

      const result = await service.findOne(1);

      expect(result.rating).toBe(4.5);
      expect(result.reviewCount).toBe(2);
    });

    it('cache hit 인 draft 상품이라도 비관리자는 NotFoundException', async () => {
      cacheService.get.mockResolvedValue({ id: 1, status: ProductStatus.DRAFT });

      await expect(service.findOne(1, false)).rejects.toThrow(NotFoundException);
    });
  });

  describe('findBulk', () => {
    it('빈 배열 입력 시 빈 배열 반환', async () => {
      const result = await service.findBulk([]);
      expect(result).toEqual([]);
    });

    it('비관리자는 ACTIVE 상태만 필터링', async () => {
      qb.getMany.mockResolvedValue([
        { id: 1, price: 1000, status: ProductStatus.ACTIVE } as Product,
        { id: 2, price: 1000, status: ProductStatus.HIDDEN } as Product,
      ]);
      reviewQb.getRawMany.mockResolvedValue([]);

      const result = await service.findBulk([1, 2], false);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(1);
    });

    it('bulk 상품 응답에 product_attributes 와 attributeType 을 포함한다', async () => {
      qb.getMany.mockResolvedValue([{ id: 1, price: 1000, status: ProductStatus.ACTIVE } as Product]);
      reviewQb.getRawMany.mockResolvedValue([]);

      await service.findBulk([1], false);

      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('product.attributes', 'attribute');
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'attribute.attributeType',
        'attributeType',
      );
    });

    it('bulk 상품 응답에 대표 이미지와 두 번째 갤러리 이미지를 포함한다', async () => {
      qb.getMany.mockResolvedValue([{
        id: 1,
        price: 1000,
        status: ProductStatus.ACTIVE,
        images: [
          { url: '/products/original.jpg', thumbnailUrl: '/product-thumbnails/thumb.webp' },
          { url: '/products/second.jpg', sortOrder: 1, isThumbnail: false },
        ],
      }]);
      reviewQb.getRawMany.mockResolvedValue([]);

      const result = await service.findBulk([1], false);

      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'product.images',
        'image',
      );
      expect(result[0].images).toEqual([{
        url: '/products/original.jpg',
        thumbnailUrl: '/product-thumbnails/thumb.webp',
      }, { url: '/products/second.jpg', sortOrder: 1, isThumbnail: false }]);
    });

    it('옵션을 같은 bulk 쿼리로 반환하고 decimal 가격을 숫자로 직렬화한다', async () => {
      qb.getMany.mockResolvedValue([
        {
          id: '1',
          status: ProductStatus.ACTIVE,
          price: '10000.00',
          salePrice: '9000.00',
          options: [{
            id: '10',
            name: '포장',
            nameEn: 'Packaging',
            value: '목함',
            valueEn: 'Wooden box',
            priceAdjustment: '1500.00',
          }],
        } as unknown as Product,
      ]);
      reviewQb.getRawMany.mockResolvedValue([]);

      const result = await service.findBulk([1], false, 'en');

      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('product.options', 'option');
      expect(result[0]).toMatchObject({
        price: 10000,
        salePrice: 9000,
        options: [{
          id: 10,
          name: 'Packaging',
          value: 'Wooden box',
          priceAdjustment: 1500,
        }],
      });
      expect(typeof result[0].options[0].priceAdjustment).toBe('number');
    });

    it.each([null, '', 'not-a-number', 'Infinity'])(
      'bulk 상품의 잘못된 필수 가격 %p 을 거부한다',
      async (price) => {
        qb.getMany.mockResolvedValue([
          {
            id: '1',
            status: ProductStatus.ACTIVE,
            price,
            salePrice: null,
            options: [],
          } as unknown as Product,
        ]);
        reviewQb.getRawMany.mockResolvedValue([]);

        await expect(service.findBulk([1], false)).rejects.toThrow(
          'Invalid product price in bulk response',
        );
      },
    );

    it.each(['0', '-1', '9007199254740992'])(
      'bulk 상품의 unsafe ID %s 를 거부한다',
      async (id) => {
        qb.getMany.mockResolvedValue([
          {
            id,
            status: ProductStatus.ACTIVE,
            price: '1000.00',
            salePrice: null,
            options: [],
          } as unknown as Product,
        ]);
        reviewQb.getRawMany.mockResolvedValue([]);

        await expect(service.findBulk([1], false)).rejects.toThrow(
          'Invalid product identifier in bulk response',
        );
      },
    );

    it('bulk 상품의 unsafe option ID를 거부한다', async () => {
      qb.getMany.mockResolvedValue([
        {
          id: '1',
          status: ProductStatus.ACTIVE,
          price: '1000.00',
          salePrice: null,
          options: [{
            id: '9007199254740992',
            name: '포장',
            value: '상자',
            priceAdjustment: '100.00',
          }],
        } as unknown as Product,
      ]);
      reviewQb.getRawMany.mockResolvedValue([]);

      await expect(service.findBulk([1], false)).rejects.toThrow(
        'Invalid product identifier in bulk response',
      );
    });

    it('비관리자 bulk 조회는 현재 locale에서 숨김 처리된 상품을 제외한다', async () => {
      qb.getMany.mockResolvedValue([
        { id: 1, price: 1000, status: ProductStatus.ACTIVE, isVisibleEn: true } as Product,
        { id: 2, price: 1000, status: ProductStatus.ACTIVE, isVisibleEn: false } as Product,
      ]);
      reviewQb.getRawMany.mockResolvedValue([]);

      const result = await service.findBulk([1, 2], false, 'en');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(1);
    });

    it('비관리자 bulk cache hit 에도 hidden 상품을 반환하지 않는다', async () => {
      cacheService.get.mockResolvedValue([
        { id: 1, price: 1000, status: ProductStatus.ACTIVE } as Product,
        { id: 2, price: 1000, status: ProductStatus.HIDDEN } as Product,
      ]);

      const result = await service.findBulk([1, 2], false);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(1);
      expect(productRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('관리자 bulk cache 는 hidden 상품도 반환한다', async () => {
      cacheService.get.mockResolvedValue([
        { id: 1, price: 1000, status: ProductStatus.ACTIVE } as Product,
        { id: 2, price: 1000, status: ProductStatus.HIDDEN } as Product,
      ]);

      const result = await service.findBulk([1, 2], true);

      expect(result).toHaveLength(2);
    });
  });

  describe('autocomplete', () => {
    it('q 길이 < 2 면 빈 배열', async () => {
      const result = await service.autocomplete('a');

      expect(result).toEqual([]);
    });

    it('정상 호출 시 LIKE 쿼리 + status=ACTIVE 조건', async () => {
      qb.getMany.mockResolvedValue([{ id: 1, name: '보이차', slug: 'pu-erh' } as Product]);

      const result = await service.autocomplete('보이');

      expect(qb.where).toHaveBeenCalledWith('p.name LIKE :q', { q: '보이%' });
      expect(qb.andWhere).toHaveBeenCalledWith('p.status = :status', {
        status: ProductStatus.ACTIVE,
      });
      expect(result).toEqual([{ id: 1, name: '보이차', slug: 'pu-erh' }]);
    });
  });

  describe('locale 적용', () => {
    it.each([false, true])('localizes category description with cached=%s', async (cached) => {
      const product = {
        id: 1, status: ProductStatus.ACTIVE,
        category: { name: '자사호', nameEn: 'Teapots', description: '카테고리 소개', descriptionEn: 'About teapots' },
      } as Product;
      if (cached) cacheService.get.mockResolvedValue(product);
      else qb.getOne.mockResolvedValue(product);
      reviewQb.getRawMany.mockResolvedValue([]);

      const result = await service.findOne(1, false, 'en');
      expect(result.category?.name).toBe('Teapots');
      expect(result.category?.description).toBe('About teapots');
      expect(product.category?.description).toBe('카테고리 소개');
    });

    it('locale=en 이면 nameEn 으로 name 덮어쓴다', async () => {
      qb.getOne.mockResolvedValue({
        id: 1,
        status: ProductStatus.ACTIVE,
        name: '보이차',
        nameEn: 'Pu-erh',
      } as unknown as Product);
      reviewQb.getRawMany.mockResolvedValue([]);

      const result = await service.findOne(1, false, 'en');

      expect(result.name).toBe('Pu-erh');
    });
  });
});
