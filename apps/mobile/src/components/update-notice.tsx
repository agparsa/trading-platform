import React, { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { BottomSheet } from './bottom-sheet';
import { Row, SheetBody } from './rows';
import { Button, Card } from './ui';
import { useT } from '../lib/i18n';
import { secureStore } from '../lib/secure-store';
import { useSession } from '../lib/session';
import { useTour } from '../lib/tour';
import { installed, useAppUpdate } from '../lib/use-app-update';

const LATER_KEY = 'tp.update.later';

/** Long enough for the first screen to be read before something is laid over it. */
const SETTLE_MS = 2_500;

/**
 * That there is a newer version, said once for each: a sheet over the first screen
 * after signing in. "Later" is remembered, and More keeps the way to it.
 */
export function UpdateSheet(): React.ReactElement {
  const t = useT();
  const update = useAppUpdate();
  const { signedIn } = useSession();
  const { visible: touring } = useTour();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (update === null || !signedIn || touring) return;
    let current = true;
    const timer = setTimeout(() => {
      void secureStore
        .get(LATER_KEY)
        .catch(() => null)
        .then((later) => {
          if (current && later !== String(update.versionCode)) setOpen(true);
        });
    }, SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [update, signedIn, touring]);

  const close = () => {
    setOpen(false);
    if (update !== null) {
      void secureStore.set(LATER_KEY, String(update.versionCode)).catch(() => undefined);
    }
  };

  return (
    <BottomSheet visible={open && update !== null} onClose={close}>
      {update === null ? null : (
        <SheetBody
          title={t('update.ready', { version: update.version })}
          hint={[update.notes, t('update.over', { version: installed.version })]
            .filter((line) => line !== '')
            .join('\n\n')}
        >
          <Button
            label={t('update.get')}
            icon="deposit"
            onPress={() => {
              void Linking.openURL(update.url).catch(() => undefined);
              close();
            }}
          />
          <Button label={t('update.later')} variant="secondary" onPress={close} />
        </SheetBody>
      )}
    </BottomSheet>
  );
}

/** The same, for as long as it is so, where somebody looks for it. */
export function UpdateCard(): React.ReactElement | null {
  const t = useT();
  const update = useAppUpdate();
  if (update === null) return null;
  return (
    <Card>
      <Row
        icon="deposit"
        title={t('update.ready', { version: update.version })}
        detail={t('update.over', { version: installed.version })}
        onPress={() => void Linking.openURL(update.url).catch(() => undefined)}
        first
        last
      />
    </Card>
  );
}
