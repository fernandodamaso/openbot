import { switchPreference } from "./secure-preference";

const preference = switchPreference("openbot.mobile.full-quality-photos.v1", false);

export const usePhotoQualityPreference = preference.store;
export const loadPhotoQualityPreference = preference.load;
export const savePhotoQualityPreference = preference.save;
