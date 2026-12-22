// Muse无限画布 brand mark — v0.10.0: user's portrait photo (cropped square
// from the original image, identical artwork to the Android launcher icon,
// Windows icon and web favicon).
import appIcon from "./assets/app-icon.png";

export function BrandMark({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={appIcon}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className={`${className ?? ""} shrink-0 rounded-[24%] object-cover`}
      style={{ width: size, height: size }}
      draggable={false}
    />
  );
}
