import type { JSX } from "@solidjs/web";
import star from "./assets/licensed-star.webp";
import { cx } from "./utils";

export function LicensedStar(props: { class?: string | undefined }): JSX.Element {
  return <img class={cx("ui-licensed-star", props.class)} src={star} alt="" draggable="false" />;
}
