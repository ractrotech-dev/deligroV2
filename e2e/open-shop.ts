import { setShop } from "./lib";
/** The test shop is visible to customers only while tests run. */
export default async function openShop() {
  await setShop(true);
}
