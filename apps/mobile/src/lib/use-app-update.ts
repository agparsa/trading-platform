import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { apiBaseUrl } from './api';
import { isNewer, readVersion, versionUrl, type AppVersion } from './app-update';

/** What is installed: "2.1.0", and Android's number for it. */
export const installed = {
  version: Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '',
  code: codeOf(
    Application.nativeBuildVersion ?? String(Constants.expoConfig?.android?.versionCode ?? ''),
  ),
};

function codeOf(value: string): number | null {
  return /^\d+$/.test(value) ? Number(value) : null;
}

let looked: Promise<AppVersion | null> | null = null;

async function look(): Promise<AppVersion | null> {
  const origin = apiBaseUrl();
  const answer = await fetch(versionUrl(origin, Date.now()));
  if (!answer.ok) return null;
  const latest = readVersion(await answer.json(), origin);
  return latest !== null && isNewer(latest, installed.code) ? latest : null;
}

/**
 * A newer version than the one running, or `null`.
 *
 * The app is handed out from the platform's own site, where no store tells anybody
 * that there is a newer one. A stop that would not move back was in every version
 * for months, and a repair nobody hears of repairs nothing. Asked once a launch, and
 * not of an iPhone, which has no such file.
 */
export function useAppUpdate(): AppVersion | null {
  const [update, setUpdate] = useState<AppVersion | null>(null);
  useEffect(() => {
    if (Platform.OS === 'ios') return;
    let current = true;
    looked ??= look().catch(() => {
      // No signal, or no such file yet: the next screen that asks tries again.
      looked = null;
      return null;
    });
    void looked.then((found) => {
      if (current) setUpdate(found);
    });
    return () => {
      current = false;
    };
  }, []);
  return update;
}
