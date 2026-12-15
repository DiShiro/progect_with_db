process.env.NODE_ENV = 'test';

const {
  sequelize,
  User,
  Category,
  Product,
  Order,
  OrderItem,
} = require('../src/models');

let counter = 0;
const uniq = () => `${Date.now()}_${++counter}`;

const createUser = (overrides = {}) =>
  User.create({
    name: 'Test User',
    email: `user_${uniq()}@example.com`,
    ...overrides,
  });

const createCategory = (overrides = {}) =>
  Category.create({
    name: `Category ${uniq()}`,
    slug: `cat-${uniq()}`,
    ...overrides,
  });

const createProduct = (category, overrides = {}) =>
  Product.create({
    name: `Product ${uniq()}`,
    sku: `SKU-${uniq()}`,
    price: 100,
    stock: 10,
    categoryId: category.id,
    ...overrides,
  });

const createOrder = (user, overrides = {}) =>
  Order.create({
    userId: user.id,
    status: 'pending',
    totalAmount: 0,
    ...overrides,
  });

const createOrderItem = (order, product, overrides = {}) =>
  OrderItem.create({
    orderId: order.id,
    productId: product.id,
    quantity: 1,
    unitPrice: product.price,
    ...overrides,
  });

beforeAll(async () => {
  await sequelize.sync({ force: true });
  await sequelize.query('PRAGMA foreign_keys = ON;');
});

afterAll(async () => {
  await sequelize.close();
});

beforeEach(async () => {
  await sequelize.query('PRAGMA foreign_keys = ON;');

  await OrderItem.destroy({ where: {} });
  await Order.destroy({ where: {} });
  await Product.destroy({ where: {} });
  await Category.destroy({ where: {} });
  await User.destroy({ where: {} });
});

test('1. создаёт пользователя с валидными данными и возвращает id, роль по умолчанию customer', async () => {
  const user = await createUser({ name: 'Alice' });
  expect(user.id).toBeDefined();
  expect(user.role).toBe('customer');
});

test('2. отклоняет создание пользователя с невалидным email', async () => {
  await expect(
    User.create({ name: 'Bad Email', email: 'not-an-email' })
  ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
});

test('3. отклоняет создание пользователя с дублирующимся email', async () => {
  const email = `dup_${uniq()}@example.com`;
  await createUser({ email });
  await expect(
    User.create({ name: 'Duplicate', email })
  ).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
});

test('4. создаёт категорию и отклоняет дубликат по slug и name независимо', async () => {
  const category = await Category.create({
    name: `Cat ${uniq()}`,
    slug: `slug-${uniq()}`,
  });
  expect(category.id).toBeDefined();

  await expect(
    Category.create({ name: `Other ${uniq()}`, slug: category.slug })
  ).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });

  await expect(
    Category.create({ name: category.name, slug: `other-${uniq()}` })
  ).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
});

test('5. отклоняет создание продукта с отрицательной ценой', async () => {
  const category = await createCategory();
  await expect(
    createProduct(category, { price: -10 })
  ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
});

test('6. отклоняет создание продукта с отрицательным stock', async () => {
  const category = await createCategory();
  await expect(
    createProduct(category, { stock: -5 })
  ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
});

test('7. создаёт продукт с валидной категорией и корректно связывает', async () => {
  const category = await createCategory();
  const product = await createProduct(category);
  expect(product.categoryId).toBe(category.id);

  const fullProduct = await Product.findByPk(product.id, {
    include: [{ model: Category, as: 'category' }],
  });
  expect(fullProduct.category.id).toBe(category.id);
});

test('8. отклоняет создание продукта с несуществующим categoryId', async () => {
  const category = await createCategory();
  await expect(
    createProduct(category, { categoryId: 9999 })
  ).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
});

test('9. отклоняет создание OrderItem с quantity = 0', async () => {
  const user = await createUser();
  const category = await createCategory();
  const product = await createProduct(category);
  const order = await createOrder(user);

  await expect(
    createOrderItem(order, product, { quantity: 0 })
  ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
});

test('10. отклоняет создание OrderItem с несуществующим productId', async () => {
  const user = await createUser();
  const order = await createOrder(user);

  await expect(
    OrderItem.create({
      orderId: order.id,
      productId: 9999,
      quantity: 1,
      unitPrice: 10,
    })
  ).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
});

test('11. удаление пользователя каскадно удаляет его заказы', async () => {
  const user = await createUser();
  await createOrder(user);
  await createOrder(user);
  await user.destroy();
  expect(await Order.count({ where: { userId: user.id } })).toBe(0);
});

test('12. удаление пользователя каскадно удаляет заказы и их позиции', async () => {
  const user = await createUser();
  const category = await createCategory();
  const product = await createProduct(category);
  const order = await createOrder(user);
  await createOrderItem(order, product);

  await user.destroy();

  expect(await Order.count({ where: { userId: user.id } })).toBe(0);
  expect(await OrderItem.count({ where: { orderId: order.id } })).toBe(0);
});

test('13. удаление заказа каскадно удаляет его позиции', async () => {
  const user = await createUser();
  const category = await createCategory();
  const product = await createProduct(category);

  const order1 = await createOrder(user);
  const order2 = await createOrder(user);

  await createOrderItem(order1, product);
  await createOrderItem(order1, product);
  await createOrderItem(order1, product);
  await createOrderItem(order2, product);

  await order1.destroy();

  expect(await OrderItem.count({ where: { orderId: order1.id } })).toBe(0);
  expect(await OrderItem.count({ where: { orderId: order2.id } })).toBe(1);
});

test('14. удаление пользователя не затрагивает товары и категории', async () => {
  const user = await createUser();
  const category = await createCategory();
  await createProduct(category);

  const productsBefore = await Product.count();
  const categoriesBefore = await Category.count();

  await user.destroy();

  expect(await Product.count()).toBe(productsBefore);
  expect(await Category.count()).toBe(categoriesBefore);
});

test('15. удаление заказа одного пользователя не затрагивает заказы другого', async () => {
  const user1 = await createUser();
  const user2 = await createUser();
  await createOrder(user1);
  await createOrder(user2);

  await user1.destroy();

  expect(await Order.count({ where: { userId: user1.id } })).toBe(0);
  expect(await Order.count({ where: { userId: user2.id } })).toBe(1);
});

test('16. нельзя удалить категорию, в которой есть товары', async () => {
  const category = await createCategory();
  await createProduct(category);
  await expect(category.destroy()).rejects.toMatchObject({
    name: 'SequelizeForeignKeyConstraintError',
  });
});

test('17. можно удалить категорию после удаления всех её товаров', async () => {
  const category = await createCategory();
  const product = await createProduct(category);
  await product.destroy();
  await category.destroy();
  expect(await Category.count()).toBe(0);
});

test('18. нельзя удалить товар, который присутствует в заказе', async () => {
  const user = await createUser();
  const category = await createCategory();
  const product = await createProduct(category);
  const order = await createOrder(user);
  await createOrderItem(order, product);

  await expect(product.destroy()).rejects.toMatchObject({
    name: 'SequelizeForeignKeyConstraintError',
  });
});

test('19. можно удалить товар, который не входит ни в один заказ', async () => {
  const category = await createCategory();
  const product = await createProduct(category);
  await product.destroy();
  expect(await Product.count()).toBe(0);
});

test('20. удаление заказа снимает RESTRICT с товара', async () => {
  const user = await createUser();
  const category = await createCategory();
  const product = await createProduct(category);
  const order = await createOrder(user);
  await createOrderItem(order, product);

  await order.destroy();

  await product.destroy();

  expect(await Product.count({ where: { id: product.id } })).toBe(0);
});
test('21. Order.findAll с include items и product возвращает полную структуру заказа', async () => {
  const user = await createUser();
  const category = await createCategory();
  const product = await createProduct(category);
  const order = await createOrder(user);
  await createOrderItem(order, product, { quantity: 2 });

  const orders = await Order.findAll({
    where: { id: order.id },
    include: [
      {
        model: OrderItem,
        as: 'items',
        include: [{ model: Product, as: 'product' }],
      },
    ],
  });

  expect(orders).toHaveLength(1);
  expect(orders[0].items).toHaveLength(1);
  expect(orders[0].items[0].product.name).toBe(product.name);
  expect(orders[0].items[0].quantity).toBe(2);
});

test('22. User.findByPk с include orders и вложенным items возвращает все заказы пользователя', async () => {
  const user = await createUser();
  const category = await createCategory();
  const product = await createProduct(category);
  const order = await createOrder(user);
  await createOrderItem(order, product);

  const foundUser = await User.findByPk(user.id, {
    include: [
      {
        model: Order,
        as: 'orders',
        include: [{ model: OrderItem, as: 'items' }],
      },
    ],
  });

  expect(foundUser.orders).toHaveLength(1);
  expect(foundUser.orders[0].items).toHaveLength(1);
});

test('23. Product.findAll с include category и where по slug возвращает только товары этой категории', async () => {
  const category1 = await createCategory();
  const category2 = await createCategory();
  const product1 = await createProduct(category1);
  await createProduct(category2);

  const products = await Product.findAll({
    include: [
      {
        model: Category,
        as: 'category',
        where: { slug: category1.slug },
        attributes: ['id', 'name', 'slug'],
      },
    ],
  });

  expect(products).toHaveLength(1);
  expect(products[0].id).toBe(product1.id);
});

test('24. Product.findAll с active: false возвращает только неактивные товары', async () => {
  const category = await createCategory();
  await createProduct(category, { active: true });
  const inactiveProduct = await createProduct(category, { active: false });

  const inactiveProducts = await Product.findAll({ where: { active: false } });

  expect(inactiveProducts).toHaveLength(1);
  expect(inactiveProducts[0].id).toBe(inactiveProduct.id);
});