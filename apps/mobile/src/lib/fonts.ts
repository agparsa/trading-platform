/**
 * The app's faces, bundled with it so they work offline from the first launch:
 * Inter for words and Barlow Semi Condensed for figures — the web terminal's
 * pair. Inter is drawn for screens; the figures come from road and instrument
 * lettering, narrower, set with tabular digits so a ticking price keeps its
 * place.
 *
 * Only the weights the screens use are bundled; each file is required on its
 * own so the other weights stay out of the APK.
 */
export const FONT_FILES = {
  Inter_400Regular: require('@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf') as number,
  Inter_500Medium: require('@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf') as number,
  Inter_600SemiBold:
    require('@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf') as number,
  Inter_700Bold: require('@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf') as number,
  Inter_800ExtraBold:
    require('@expo-google-fonts/inter/800ExtraBold/Inter_800ExtraBold.ttf') as number,
  BarlowSemiCondensed_500Medium:
    require('@expo-google-fonts/barlow-semi-condensed/500Medium/BarlowSemiCondensed_500Medium.ttf') as number,
  BarlowSemiCondensed_600SemiBold:
    require('@expo-google-fonts/barlow-semi-condensed/600SemiBold/BarlowSemiCondensed_600SemiBold.ttf') as number,
  BarlowSemiCondensed_700Bold:
    require('@expo-google-fonts/barlow-semi-condensed/700Bold/BarlowSemiCondensed_700Bold.ttf') as number,
} as const;
