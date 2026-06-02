import { createContext, useContext } from "react";
import type { BrandKit } from "../../brand/schema";
import { defaultBrand } from "../../brand/defaults";

export const BrandContext = createContext<BrandKit>(defaultBrand);

export function useBrand(): BrandKit {
  return useContext(BrandContext);
}
