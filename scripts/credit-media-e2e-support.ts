import type { CreditMediaModel } from "@openbot/contracts/credit-media";

export function creditMediaModel(
  fields: Partial<CreditMediaModel> & Pick<CreditMediaModel, "id" | "kind">,
): CreditMediaModel {
  return {
    name: fields.id,
    maker: "Maker",
    variant: null,
    aspects: ["1:1"],
    defaultAspect: "1:1",
    resolutions: [],
    defaultResolution: null,
    durations: [],
    defaultDuration: null,
    frames: 0,
    references: 0,
    audio: false,
    maxCount: 1,
    promptRequired: true,
    prices: [{ resolution: null, unit: fields.kind === "video" ? "second" : "item", credits: 1, silentCredits: null }],
    ...fields,
  };
}
