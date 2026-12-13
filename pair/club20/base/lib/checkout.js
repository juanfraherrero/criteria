import { MINIMUM_SUBTOTAL, FREE_SHIPPING_SUBTOTAL, SHIPPING_COST, discountFor } from '../public/terms.js';

function reject(code, message) {
  throw Object.assign(new Error(message), { code });
}

export function quote(products, order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) {
    reject('INVALID_ORDER', 'El pedido no es válido.');
  }

  const { items, delivery, postalCode, coupon } = order;

  if (!Array.isArray(items) || items.length === 0) {
    reject('INVALID_ITEMS', 'Agregá al menos un producto al pedido.');
  }
  if (delivery !== 'pickup' && delivery !== 'ship') {
    reject('INVALID_DELIVERY', 'Elegí retiro o envío.');
  }
  if (
    delivery === 'ship' &&
    (typeof postalCode !== 'string' || postalCode.length !== 4 || /[^0-9]/u.test(postalCode))
  ) {
    reject('INVALID_POSTAL_CODE', 'Ingresá un código postal de 4 dígitos.');
  }
  if (coupon !== undefined && coupon !== 'MAYOR10') {
    reject('INVALID_COUPON', 'El cupón no es válido.');
  }

  const catalog = new Map(products.map((product) => [product.sku, product]));
  const seen = new Set();
  let subtotal = 0;
  const quotedItems = items.map((item) => {
    const { sku, quantity } = item ?? {};
    if (typeof sku !== 'string' || sku.length === 0) {
      reject('INVALID_SKU', 'El código de producto no es válido.');
    }
    if (seen.has(sku)) {
      reject('DUPLICATE_SKU', 'El pedido tiene productos repetidos.');
    }
    seen.add(sku);

    const product = catalog.get(sku);
    if (!product) {
      reject('UNKNOWN_SKU', 'Uno de los productos no existe.');
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      reject('INVALID_QUANTITY', 'La cantidad debe ser un número entero positivo válido.');
    }
    if (quantity > product.stock) {
      reject('OUT_OF_STOCK', 'No hay suficiente stock para completar el pedido.');
    }

    const unitPrice = product.price;
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) {
      reject('INVALID_AMOUNT', 'No se pudo calcular el importe del pedido.');
    }
    subtotal += unitPrice * quantity;
    if (!Number.isSafeInteger(subtotal)) {
      reject('INVALID_AMOUNT', 'No se pudo calcular el importe del pedido.');
    }
    return { sku, quantity, unitPrice };
  });

  if (subtotal < MINIMUM_SUBTOTAL) {
    reject('MINIMUM_SUBTOTAL', 'La compra mínima es de $10.000.');
  }
  const discount = discountFor(subtotal, coupon);
  const discountedSubtotal = subtotal - discount;
  const shipping = delivery === 'ship' && discountedSubtotal < FREE_SHIPPING_SUBTOTAL ? SHIPPING_COST : 0;
  const total = discountedSubtotal + shipping;
  if (!Number.isSafeInteger(total)) {
    reject('INVALID_AMOUNT', 'No se pudo calcular el importe del pedido.');
  }

  return { items: quotedItems, subtotal, discount, shipping, total };
}
