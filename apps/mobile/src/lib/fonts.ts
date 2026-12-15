/**
 * The app's faces, bundled with it so they work offline from the first launch:
 * Barlow for words, and Barlow Semi Condensed for figures — the same drawing,
 * narrower, set with tabular digits so a ticking price keeps its place. Both
 * come from road and instrument lettering, which is the look the app wants: a
 * panel read at a glance.
 *
 * Only the weights the screens use are bundled; each file is required on its
 * own so the other weights stay out of the APK.
 */
export const FONT_FILES = {
  Barlow_400Regular:
    require('@expo-google-fonts/barlow/400Regular/Barlow_400Regular.ttf') as number,
  Barlow_500Medium: require('@expo-google-fonts/barlow/500Medium/Barlow_500Medium.ttf') as number,
  Barlow_600SemiBold:
    require('@expo-google-fonts/barlow/600SemiBold/Barlow_600SemiBold.ttf') as number,
  Barlow_700Bold: require('@expo-google-fonts/barlow/700Bold/Barlow_700Bold.ttf') as number,
  Barlow_800ExtraBold:
    require('@expo-google-fonts/barlow/800ExtraBold/Barlow_800ExtraBold.ttf') as number,
  BarlowSemiCondensed_500Medium:
    require('@expo-google-fonts/barlow-semi-condensed/500Medium/BarlowSemiCondensed_500Medium.ttf') as number,
  BarlowSemiCondensed_600SemiBold:
    require('@expo-google-fonts/barlow-semi-condensed/600SemiBold/BarlowSemiCondensed_600SemiBold.ttf') as number,
  BarlowSemiCondensed_700Bold:
    require('@expo-google-fonts/barlow-semi-condensed/700Bold/BarlowSemiCondensed_700Bold.ttf') as number,
} as const;
