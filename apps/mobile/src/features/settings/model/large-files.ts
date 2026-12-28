import { switchPreference } from "./secure-preference";

const preference = switchPreference("openbot.mobile.large-files.v1", false);

export const useLargeFilePreference = preference.store;
export const loadLargeFilePreference = preference.load;
export const saveLargeFilePreference = preference.save;
