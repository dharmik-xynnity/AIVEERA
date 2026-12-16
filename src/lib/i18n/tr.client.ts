"use client";

import { useContext } from "react";
import { TrContext } from "./client";

/** Interface text in the visitor's language (client components and anything rendered inside them). */
export function useTr() {
  return useContext(TrContext);
}
