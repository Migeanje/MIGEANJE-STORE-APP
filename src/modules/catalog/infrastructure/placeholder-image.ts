import type { CategoryRef } from "@/modules/catalog/domain/category";
import type { ProductImage } from "@/modules/catalog/domain/product";

/** Neutral category silhouette, until there is real product photography. */
export function placeholderImage(
  category: CategoryRef,
  productName: string,
): ProductImage {
  return {
    src: `/mock/products/${category.slug}.svg`,
    alt: `Imagen referencial de ${productName}`,
    width: 640,
    height: 640,
  };
}
