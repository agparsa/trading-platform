import { useSyncExternalStore } from 'react';
import { Favourites } from './favourites';
import { secureStore } from './secure-store';

/** One list for the app: a star pressed on one screen is pressed on all of them. */
export const favourites = new Favourites(secureStore);
void favourites.load();

export function useFavourites(): readonly string[] {
  return useSyncExternalStore(favourites.subscribe, favourites.list, favourites.list);
}
