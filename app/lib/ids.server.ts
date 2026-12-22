/**
 * Random ids (nanoid, Web Crypto underneath). Lowercase letters and digits
 * only, so they're safe in URLs, R2 keys and the strict patterns that check
 * them (IMAGE_ID_PATTERN, STAY_ID_PATTERN).
 */
import { customAlphabet } from "nanoid";

const LOWER_ALPHANUMERIC = "abcdefghijklmnopqrstuvwxyz0123456789";

const imageSuffix = customAlphabet(LOWER_ALPHANUMERIC, 16);
const stayId = customAlphabet(LOWER_ALPHANUMERIC, 12);
const networkSuffix = customAlphabet(LOWER_ALPHANUMERIC, 10);

/** `img_` + 16: a stored photo (R2 `media/<id>`). */
export const newImageId = () => `img_${imageSuffix()}`;
/** 12: a stay; it's the visible half of the private link. */
export const newStayId = () => stayId();
/** `net_` + 10: a home network row. */
export const newNetworkId = () => `net_${networkSuffix()}`;
