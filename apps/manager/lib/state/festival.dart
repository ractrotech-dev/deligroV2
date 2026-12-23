import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'prefs.dart';
import 'providers.dart';

const festivalCacheKey = 'festival';

/// Asks which festival Deligro is running: when the app starts and each time it
/// comes back to the front. The last answer is kept on the phone.
final festivalStoreProvider = Provider<FestivalStore>((ref) {
  final prefs = ref.watch(prefsProvider);
  final store = FestivalStore(
    fetch: () => ref.read(apiProvider).get('/api/festival', query: const {'app': 'manager'}),
    readCache: () => prefs.getString(festivalCacheKey),
    writeCache: (v) => v == null ? prefs.remove(festivalCacheKey) : prefs.setString(festivalCacheKey, v),
  );
  final life = AppLifecycleListener(onResume: store.refresh);
  ref.onDispose(() {
    life.dispose();
    store.dispose();
  });
  store.refresh();
  return store;
});

/// The running festival, or null for the normal look.
class FestivalNotifier extends Notifier<Festival?> {
  @override
  Festival? build() {
    final store = ref.watch(festivalStoreProvider);
    void changed() => state = store.value;
    store.addListener(changed);
    ref.onDispose(() => store.removeListener(changed));
    return store.value;
  }
}

final festivalProvider = NotifierProvider<FestivalNotifier, Festival?>(FestivalNotifier.new);
