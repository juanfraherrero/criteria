export const MINIMUM_SUBTOTAL = 10000;
export const FREE_SHIPPING_SUBTOTAL = 50000;
export const SHIPPING_COST = 3500;
export const discountFor = (subtotal, coupon) => (coupon === 'MAYOR10' ? Math.floor(subtotal / 10) : 0);

export function suggestPack(products, cart, delivery, coupon) {
  const catalog = new Map(products.map((product) => [product.sku, product]));
  const quantities = Object.entries(cart);
  if (quantities.length === 0) return null;

  let subtotal = 0;
  for (const [sku, quantity] of quantities) {
    const product = catalog.get(sku);
    if (!product || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
    subtotal += product.price * quantity;
  }
  if (!Number.isSafeInteger(subtotal)) return null;

  const belowMinimum = subtotal < MINIMUM_SUBTOTAL;
  const discountedSubtotal = subtotal - discountFor(subtotal, coupon);
  if (!belowMinimum && (delivery !== 'ship' || discountedSubtotal >= FREE_SHIPPING_SUBTOTAL)) return null;

  let suggestion = null;
  let bestPrice = Infinity;
  let bestInCart = false;
  for (const { sku, price, stock } of products) {
    const quantity = Object.hasOwn(cart, sku) ? cart[sku] : 0;
    if (quantity >= stock || price > bestPrice) continue;
    const inCart = quantity > 0;
    if (price === bestPrice && (bestInCart || !inCart)) continue;

    const nextSubtotal = subtotal + price;
    let saving = 0;
    if (belowMinimum) {
      if (nextSubtotal < MINIMUM_SUBTOTAL) continue;
    } else {
      const nextDiscountedSubtotal = nextSubtotal - discountFor(nextSubtotal, coupon);
      if (nextDiscountedSubtotal < FREE_SHIPPING_SUBTOTAL) continue;
      saving = discountedSubtotal + SHIPPING_COST - nextDiscountedSubtotal;
      if (saving <= 0) continue;
    }
    suggestion = { sku, saving };
    bestPrice = price;
    bestInCart = inCart;
  }

  return suggestion;
}
