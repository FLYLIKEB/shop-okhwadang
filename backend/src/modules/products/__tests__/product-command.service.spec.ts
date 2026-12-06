import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ObjectLiteral, Repository } from 'typeorm';
import { ProductCommandService } from '../product-command.service';
import { Product } from '../entities/product.entity';
import { ProductImage } from '../entities/product-image.entity';
import { ProductOption } from '../entities/product-option.entity';
import { CacheService } from '../../cache/cache.service';
import { RestockAlertsService } from '../../restock-alerts/restock-alerts.service';

type RepoMock<T extends ObjectLiteral> = jest.Mocked<
  Pick<Repository<T>, 'find' | 'findOne' | 'create' | 'save' | 'remove'>
>;

function createRepoMock<T extends ObjectLiteral>(): RepoMock<T> {
  return {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
  } as unknown as RepoMock<T>;
}

interface ManagerMock {
  findOne: jest.Mock;
  findOneByOrFail: jest.Mock;
  update: jest.Mock;
  create: jest.Mock;
  save: jest.Mock;
  delete: jest.Mock;
  find: jest.Mock;
}

describe('ProductCommandService', () => {
  let service: ProductCommandService;
  let productRepo: RepoMock<Product>;
  let cacheService: { del: jest.Mock; delPattern: jest.Mock };
  let restockAlerts: { processProductRestock: jest.Mock };
  let manager: ManagerMock;
  let dataSource: { transaction: jest.Mock };

  beforeEach(async () => {
    productRepo = createRepoMock<Product>();
    cacheService = {
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    restockAlerts = {
      processProductRestock: jest.fn().mockResolvedValue(undefined),
    };
    manager = {
      findOne: jest.fn(),
      findOneByOrFail: jest.fn().mockResolvedValue({}),
      update: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
      find: jest.fn().mockResolvedValue([]),
    };
    dataSource = {
      transaction: jest.fn().mockImplementation(async (cb: (m: ManagerMock) => Promise<unknown>) => cb(manager)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductCommandService,
        { provide: getRepositoryToken(Product), useValue: productRepo },
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: CacheService, useValue: cacheService },
        { provide: RestockAlertsService, useValue: restockAlerts },
      ],
    }).compile();

    service = module.get(ProductCommandService);
  });

  describe('pre-order terms', () => {
    it.each([null, undefined, '', '2026-02-30', 'invalid', '2026-12-01T00:00:00Z'])(
      'rejects invalid shipping date %s when enabling pre-order', async (preOrderShippingDate) => {
        await expect(service.create({ name: 'p', slug: 'p', price: 100, isPreOrder: true, preOrderShippingDate })).rejects.toThrow(BadRequestException);
        expect(dataSource.transaction).not.toHaveBeenCalled();
      },
    );

    it('persists valid shipping terms and clears terms when pre-order is disabled', async () => {
      manager.create.mockImplementation((_entity, input) => ({ id: 1, ...input }));
      manager.save.mockImplementation(async (input) => input);
      const saved = await service.create({ name: 'p', slug: 'p', price: 100, isPreOrder: true, preOrderShippingDate: '2026-12-01' });
      expect(saved).toMatchObject({ isPreOrder: true, preOrderShippingDate: '2026-12-01' });
      manager.findOne.mockResolvedValue(saved);
      await service.update(1, { isPreOrder: false });
      expect(manager.update).toHaveBeenCalledWith(Product, 1, { isPreOrder: false, preOrderShippingDate: null });
    });

    it('validates partial updates against existing pre-order terms', async () => {
      manager.findOne.mockResolvedValue({ id: 1, isPreOrder: true, preOrderShippingDate: '2026-12-01' } as Product);
      await service.update(1, { name: 'updated' });
      expect(manager.update).toHaveBeenCalledWith(Product, 1, { name: 'updated' });
      await expect(service.update(1, { preOrderShippingDate: null })).rejects.toThrow(BadRequestException);
    });
  });

  describe('create', () => {
    it.each(['', '   '])('normalizes a blank SKU %j to null on create', async (sku) => {
      manager.create.mockReturnValue({ id: 1 } as Product);
      manager.save.mockResolvedValue({ id: 1 } as Product);
      await service.create({ name: 'p', slug: 'empty-sku', price: 100, sku });
      expect(manager.create).toHaveBeenCalledWith(Product, expect.objectContaining({ sku: null }));
    });
    it('정상 생성 후 Product 반환', async () => {
      const created = { id: 1, name: '신상품', stock: 5 } as Product;
      manager.create.mockReturnValue(created);
      manager.save.mockResolvedValue(created);

      const result = await service.create({
        name: '신상품',
        slug: 'new',
        price: 1000,
      });

      expect(dataSource.transaction).toHaveBeenCalled();
      expect(result).toBe(created);
    });

    it('categoryId/salePrice/sku 미지정 시 null 로 저장', async () => {
      const created = { id: 1 } as Product;
      manager.create.mockReturnValue(created);
      manager.save.mockResolvedValue(created);

      await service.create({ name: 'p', slug: 'p1', price: 100 });

      expect(manager.create).toHaveBeenCalledWith(
        Product,
        expect.objectContaining({
          categoryId: null,
          salePrice: null,
          sku: null,
          isVisibleKo: true,
          isVisibleEn: false,
        }),
      );
    });

    it('isFreeShipping 값을 상품 생성 데이터에 포함한다', async () => {
      const created = { id: 1, isFreeShipping: true } as Product;
      manager.create.mockReturnValue(created);
      manager.save.mockResolvedValue(created);

      await service.create({ name: 'p', slug: 'free-shipping', price: 100, isFreeShipping: true });

      expect(manager.create).toHaveBeenCalledWith(
        Product,
        expect.objectContaining({ isFreeShipping: true }),
      );
    });

    it('이미지 함께 생성하면 ProductImage 도 저장', async () => {
      const created = { id: 5 } as Product;
      manager.create.mockReturnValue(created);
      manager.save.mockResolvedValue(created);

      await service.create({
        name: 'p',
        slug: 'p2',
        price: 100,
        images: [
          { url: 'a.jpg', thumbnailUrl: 'a-thumb.webp' },
          { url: 'b.jpg' },
        ],
      });

      expect(manager.save).toHaveBeenCalledTimes(2); // product + images batch
      expect(manager.create).toHaveBeenCalledWith(
        ProductImage,
        expect.objectContaining({ url: 'a.jpg', thumbnailUrl: 'a-thumb.webp' }),
      );
    });

    it('옵션 함께 생성 시 ProductOption 저장', async () => {
      const created = { id: 5 } as Product;
      manager.create.mockImplementation((_entity: unknown, data: Record<string, unknown>) => data);
      manager.save.mockResolvedValue(created);

      await service.create({
        name: 'p',
        slug: 'p-opt',
        price: 100,
        options: [
          { name: '용량', value: '100cc', priceAdjustment: 5000, stock: 3 },
          { name: '용량', value: '200cc' },
        ],
      });

      expect(manager.create).toHaveBeenCalledWith(
        ProductOption,
        expect.objectContaining({ name: '용량', value: '100cc', priceAdjustment: 5000, stock: 3, sortOrder: 0 }),
      );
      expect(manager.create).toHaveBeenCalledWith(
        ProductOption,
        expect.objectContaining({ name: '용량', value: '200cc', priceAdjustment: 0, stock: 0, sortOrder: 1 }),
      );
    });

    it('ER_DUP_ENTRY 에러는 ConflictException 으로 변환', async () => {
      const dupErr = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
      manager.create.mockReturnValue({ id: 1 } as Product);
      manager.save.mockRejectedValue(dupErr);

      await expect(
        service.create({ name: 'p', slug: 'dup', price: 100 }),
      ).rejects.toThrow(ConflictException);
    });

    it('일반 에러는 그대로 전파', async () => {
      manager.create.mockReturnValue({ id: 1 } as Product);
      manager.save.mockRejectedValue(new Error('DB down'));

      await expect(
        service.create({ name: 'p', slug: 'p3', price: 100 }),
      ).rejects.toThrow('DB down');
    });
  });

  describe('update', () => {
    it('patches metadata without stock after a sale, including an option matched by its legacy key', async () => {
      const productRow = { id: 1, stock: 7, name: 'old' };
      const optionRow = { id: 11, name: 'size', value: 'small', stock: 3 };
      manager.findOne.mockResolvedValue({ ...productRow });
      manager.find.mockResolvedValue([{ ...optionRow }]);
      manager.update.mockImplementation(async (entity, _id, patch) => Object.assign(entity === Product ? productRow : optionRow, patch));
      manager.findOneByOrFail.mockResolvedValue(productRow);
      const saved = await service.update(1, { name: 'new', options: [{ name: 'size', value: 'small', priceAdjustment: 42 }] });
      expect(saved).toMatchObject({ name: 'new', stock: 7 });
      expect(optionRow).toMatchObject({ priceAdjustment: 42, stock: 3 });
      for (const [, , patch] of manager.update.mock.calls) expect(patch).not.toHaveProperty('stock');
      expect(manager.save).not.toHaveBeenCalled();
      expect(restockAlerts.processProductRestock).not.toHaveBeenCalled();
    });

    it.each(['product', 'option'])('rejects a stale %s stock edit instead of restoring units sold', async (kind) => {
      const option = { id: 11, name: 'size', value: 'small' };
      manager.findOne.mockResolvedValue({ id: 1, stock: 7 });
      manager.find.mockResolvedValue([{ ...option, stock: 7 }]);
      const edit = { stock: 12, expectedStock: 10 }; // Three units sold since the form opened.
      await expect(service.update(1, kind === 'product' ? edit : { options: [{ ...option, ...edit }] })).rejects.toThrow(ConflictException);
      expect(manager.findOne).toHaveBeenCalledWith(Product, { where: { id: 1 }, lock: { mode: 'pessimistic_write' } });
      if (kind === 'option') expect(manager.find).toHaveBeenCalledWith(ProductOption, expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
      expect(manager.update).not.toHaveBeenCalled();
      expect(cacheService.delPattern).not.toHaveBeenCalled();
      expect(restockAlerts.processProductRestock).not.toHaveBeenCalled();
    });

    it('applies absolute edits when both locked stocks match the expected quantities', async () => {
      const option = { id: 11, name: 'size', value: 'small' };
      manager.findOne.mockResolvedValue({ id: 1, stock: 7 });
      manager.find.mockResolvedValue([{ ...option, stock: 3 }]);
      await service.update(1, { stock: 0, expectedStock: 7, options: [{ ...option, stock: 2, expectedStock: 3 }] });
      expect(manager.update).toHaveBeenCalledWith(Product, 1, { stock: 0 });
      expect(manager.update).toHaveBeenCalledWith(ProductOption, 11, { name: 'size', value: 'small', stock: 2, priceAdjustment: 0, sortOrder: 0 });
    });

    it('normalizes an explicit empty SKU to null without changing nonblank SKUs', async () => {
      manager.findOne.mockResolvedValue({ id: 1, stock: 0, sku: 'old' } as Product);
      await service.update(1, { sku: '' });
      expect(manager.update).toHaveBeenCalledWith(Product, 1, { sku: null });
      manager.update.mockClear();
      await service.update(1, { sku: ' keep ' });
      expect(manager.update).toHaveBeenCalledWith(Product, 1, { sku: ' keep ' });
    });
    it.each([
      [{ id: 99, name: 'other', value: 'value' }],
      [{ id: 11, name: 'first', value: 'value' }, { id: 11, name: 'second', value: 'value' }],
      [{ name: 'same', value: 'value' }, { name: 'same', value: 'value' }],
    ])('rejects foreign or duplicate option identities: %j', async (...options) => {
      manager.findOne.mockResolvedValue({ id: 1, stock: 0 } as Product);
      manager.find.mockResolvedValue([{ id: 11, productId: 1, name: 'old', value: 'value', stock: 0 }]);
      await expect(service.update(1, { options })).rejects.toThrow(BadRequestException);
      expect(restockAlerts.processProductRestock).not.toHaveBeenCalled();
    });

    it('dispatches only option zero-to-positive transitions after the transaction commits', async () => {
      manager.findOne.mockResolvedValue({ id: 1, stock: 5 } as Product);
      manager.find.mockResolvedValue([
        { id: 11, productId: 1, name: 'size', value: 'small', stock: 0 },
        { id: 12, productId: 1, name: 'size', value: 'large', stock: 2 },
      ]);
      let committed = false;
      dataSource.transaction.mockImplementation(async (callback: (value: ManagerMock) => Promise<unknown>) => {
        const saved = await callback(manager);
        committed = true;
        return saved;
      });
      restockAlerts.processProductRestock.mockImplementation(async () => expect(committed).toBe(true));
      await service.update(1, { options: [
        { id: 11, name: 'size', value: 'small', stock: 5 },
        { id: 12, name: 'size', value: 'large', stock: 5 },
      ] });
      expect(restockAlerts.processProductRestock).toHaveBeenCalledTimes(1);
      expect(restockAlerts.processProductRestock).toHaveBeenCalledWith(1, 0, 5, 11);
    });

    it('does not dispatch option alerts when the transaction rolls back', async () => {
      manager.findOne.mockResolvedValue({ id: 1, stock: 5 } as Product);
      manager.find.mockResolvedValue([{ id: 11, productId: 1, name: 'size', value: 'small', stock: 0 }]);
      manager.update.mockRejectedValueOnce(new Error('rollback'));
      await expect(service.update(1, { options: [{ id: 11, name: 'size', value: 'small', stock: 5 }] })).rejects.toThrow('rollback');
      expect(restockAlerts.processProductRestock).not.toHaveBeenCalled();
    });

    it('returns an actionable error for deleting an option referenced by a cart or order', async () => {
      manager.findOne.mockResolvedValue({ id: 1, stock: 0 } as Product);
      manager.find.mockResolvedValue([{ id: 11, productId: 1, name: 'size', value: 'small', stock: 0 }]);
      manager.delete.mockRejectedValueOnce(Object.assign(new Error('FK constraint'), { code: 'ER_ROW_IS_REFERENCED_2' }));
      await expect(service.update(1, { options: [] })).rejects.toThrow(BadRequestException);
    });

    it('persists explicit nulls and leaves omitted optional values intact', async () => {
      manager.findOne.mockResolvedValue({ id: 1, stock: 0, description: 'keep', salePrice: 50, sku: 'old' } as Product);
      await service.update(1, { salePrice: null, sku: null });
      expect(manager.update).toHaveBeenCalledWith(Product, 1, { salePrice: null, sku: null });
    });
    it('retains an explicitly identified option when its name and value change', async () => {
      const existing = { id: 1, stock: 0 } as Product;
      manager.findOne.mockResolvedValue(existing);
      manager.find.mockResolvedValue([{ id: 11, productId: 1, name: 'old', value: 'old', stock: 2 }]);
      await service.update(1, { options: [{ id: 11, name: 'new', value: 'new', stock: 3 } as ProductOption] });
      expect(manager.delete).not.toHaveBeenCalled();
      expect(manager.update).toHaveBeenCalledWith(ProductOption, 11, expect.objectContaining({ name: 'new', value: 'new', stock: 3 }));
    });
    it('없는 ID 수정 시 NotFoundException', async () => {
      manager.findOne.mockResolvedValue(null as unknown as Product);

      await expect(service.update(999, { name: 'x' })).rejects.toThrow(NotFoundException);
    });

    it('정상 수정 시 캐시 무효화 호출', async () => {
      const existing = { id: 1, name: 'old', stock: 5 } as Product;
      manager.findOne.mockResolvedValue(existing);

      await service.update(1, { name: 'new' });

      expect(cacheService.delPattern).toHaveBeenCalledWith('products:detail:*');
      expect(cacheService.delPattern).toHaveBeenCalledWith('products:list:*');
      expect(cacheService.delPattern).toHaveBeenCalledWith('products:bulk:*');
    });

    it('stock 변경 시 RestockAlertsService.processProductRestock 호출', async () => {
      const existing = { id: 1, stock: 0 } as Product;
      manager.findOne.mockResolvedValue(existing);
      manager.findOneByOrFail.mockResolvedValue({ id: 1, stock: 10 } as Product);

      await service.update(1, { stock: 10 });

      expect(restockAlerts.processProductRestock).toHaveBeenCalledWith(1, 0, 10);
    });

    it('stock 변경이 없으면 processProductRestock 미호출', async () => {
      const existing = { id: 1, stock: 5 } as Product;
      manager.findOne.mockResolvedValue(existing);

      await service.update(1, { name: 'newName' });

      expect(restockAlerts.processProductRestock).not.toHaveBeenCalled();
    });

    it('옵션 수정 시 기존 (name,value) 매칭은 갱신하고 미매칭은 삭제', async () => {
      const existing = { id: 1, stock: 0 } as Product;
      manager.findOne.mockResolvedValue(existing);
      manager.create.mockImplementation((_entity: unknown, data: Record<string, unknown>) => data);
      manager.find.mockResolvedValue([
        { id: 11, productId: 1, name: '용량', value: '100cc', priceAdjustment: 0, stock: 1, sortOrder: 0 },
        { id: 12, productId: 1, name: '용량', value: '300cc', priceAdjustment: 0, stock: 1, sortOrder: 1 },
      ]);

      await service.update(1, {
        options: [
          { name: '용량', value: '100cc', priceAdjustment: 2000, stock: 5 },
          { name: '용량', value: '500cc', stock: 2 },
        ],
      });

      // 매칭(100cc) 갱신 + 신규(500cc) 저장
      expect(manager.update).toHaveBeenCalledWith(ProductOption, 11, expect.objectContaining({ priceAdjustment: 2000, stock: 5 }));
      expect(manager.save).toHaveBeenCalledWith(ProductOption, expect.arrayContaining([
        expect.objectContaining({ name: '용량', value: '500cc', stock: 2 }),
      ]));
      // 미매칭(300cc) 삭제
      expect(manager.delete).toHaveBeenCalledWith(ProductOption, { id: expect.anything() });
    });

    it('options 빈 배열 지정 시 기존 옵션을 모두 삭제하고 새 옵션을 저장하지 않음', async () => {
      const existing = { id: 1, stock: 4 } as Product;
      manager.findOne.mockResolvedValue(existing);
      manager.find.mockResolvedValue([
        { id: 11, productId: 1, name: '용량', value: '100cc', priceAdjustment: 0, stock: 0, sortOrder: 0 },
      ]);

      await service.update(1, { options: [] });

      expect(manager.delete).toHaveBeenCalledWith(ProductOption, { id: expect.anything() });
      expect(manager.save).not.toHaveBeenCalledWith(ProductOption, expect.anything());
    });

    it('options 미지정 시 옵션을 건드리지 않음', async () => {
      const existing = { id: 1, stock: 0 } as Product;
      manager.findOne.mockResolvedValue(existing);

      await service.update(1, { name: 'newName' });

      expect(manager.find).not.toHaveBeenCalled();
      expect(manager.delete).not.toHaveBeenCalled();
    });

    it('이미지 교체 시 manager.delete 가 먼저 호출됨', async () => {
      const existing = { id: 1, stock: 0 } as Product;
      manager.findOne.mockResolvedValue(existing);

      await service.update(1, { images: [{ url: 'new.jpg' }] });

      expect(manager.delete).toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('returns an actionable error for a referenced product and leaves caches intact', async () => {
      productRepo.findOne.mockResolvedValue({ id: 1 } as Product);
      productRepo.remove.mockRejectedValue(Object.assign(new Error('FK constraint'), { code: 'ER_ROW_IS_REFERENCED_2' }));
      await expect(service.remove(1)).rejects.toThrow(BadRequestException);
      expect(cacheService.delPattern).not.toHaveBeenCalled();
    });

    it('없는 ID 삭제 시 NotFoundException', async () => {
      productRepo.findOne.mockResolvedValue(null as unknown as Product);

      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });

    it('정상 삭제 후 메시지 반환 및 캐시 무효화', async () => {
      const existing = { id: 1 } as Product;
      productRepo.findOne.mockResolvedValue(existing);
      productRepo.remove.mockResolvedValue(existing);

      const result = await service.remove(1);

      expect(result).toEqual({ message: '삭제되었습니다.' });
      expect(cacheService.delPattern).toHaveBeenCalledWith('products:detail:*');
      expect(cacheService.delPattern).toHaveBeenCalledWith('products:list:*');
      expect(cacheService.delPattern).toHaveBeenCalledWith('products:bulk:*');
    });
  });
});
