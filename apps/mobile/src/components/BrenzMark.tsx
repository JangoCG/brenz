import Svg, { Path, Rect } from "react-native-svg";
import { brand } from "../theme";

/** Brenz mark: two river waves (same artwork as desktop and landing page). */
export function BrenzMark({ size = 24 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Rect width={32} height={32} rx={8} fill={brand.deep} />
      <Path d="M6 20c3.5-4 6.5-4 10 0s6.5 4 10 0" fill="none" stroke={brand.river} strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M6 13c3.5-4 6.5-4 10 0s6.5 4 10 0" fill="none" stroke={brand.sand} strokeWidth={2.5} strokeLinecap="round" />
    </Svg>
  );
}
