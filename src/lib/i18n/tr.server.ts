import { use } from "react";
import { getTr } from "./server";

/** Interface text in the visitor's language, for server components that are not async. */
export function useTr() {
  return use(getTr());
}
