import { setShop } from "./lib";
export default async function closeShop() {
  if (process.env.E2E_KEEP_SHOP_OPEN !== "1") await setShop(false);
}
