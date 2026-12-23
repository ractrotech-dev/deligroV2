import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'prefs.dart';
import 'providers.dart';

/// Where the last answer is kept, so the theme is right from the first frame.
const festivalCacheKey = 'festival';

/// The one store for the running festival (Developer → Festival themes). It
/// never throws: with no answer the app simply looks the way it always does.
final festivalStoreProvider = Provider<FestivalStore>((ref) {
  final prefs = ref.watch(prefsProvider);
  final store = FestivalStore(
    fetch: () => ref.read(apiProvider).get('/api/festival', query: const {'app': 'rider'}),
    readCache: () => prefs.getString(festivalCacheKey),
    writeCache: (v) => v == null ? prefs.remove(festivalCacheKey) : prefs.setString(festivalCacheKey, v),
  );
  ref.onDispose(store.dispose);
  return store;
});

class FestivalNotifier extends Notifier<Festival?> {
  @override
  Festival? build() {
    final store = ref.watch(festivalStoreProvider);
    void sync() => state = store.value;
    store.addListener(sync);
    ref.onDispose(() => store.removeListener(sync));
    return store.value;
  }

  /// On start and each time the app comes back to the front.
  Future<void> refresh() => ref.read(festivalStoreProvider).refresh();
}

/// The festival running now, or null: no festival, no answer, or it has ended.
final festivalProvider = NotifierProvider<FestivalNotifier, Festival?>(FestivalNotifier.new);
