import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'prefs.dart';
import 'providers.dart';

/// The running festival (Developer → Festival themes), or null for the normal look.
/// [DeligroApp] refreshes it at the start and whenever the app comes back to the
/// front; the last answer is kept on the phone, so the colours are right from the
/// first frame.
class FestivalNotifier extends Notifier<Festival?> {
  static const _key = 'festival';
  late FestivalStore _store;

  @override
  Festival? build() {
    final prefs = ref.watch(prefsProvider);
    final store = FestivalStore(
      fetch: () => ref.read(apiProvider).get('/api/festival', query: {'app': 'customer'}),
      readCache: () => prefs.getString(_key),
      writeCache: (v) => v == null ? prefs.remove(_key) : prefs.setString(_key, v),
    );
    store.addListener(() => state = store.value);
    ref.onDispose(store.dispose);
    _store = store;
    return store.value;
  }

  Future<void> refresh() => _store.refresh();
}

final festivalProvider = NotifierProvider<FestivalNotifier, Festival?>(FestivalNotifier.new);

/// The greeting on Home, closed for the rest of the day. Tomorrow it is back.
class FestivalGreetingNotifier extends Notifier<String?> {
  static const _key = 'festival-closed';

  static String _today(Festival f) {
    final d = DateTime.now();
    return '${f.id} ${d.year}-${d.month}-${d.day}';
  }

  @override
  String? build() => ref.watch(prefsProvider).getString(_key);

  bool isClosed(Festival f) => state == _today(f);

  void close(Festival f) {
    state = _today(f);
    ref.read(prefsProvider).setString(_key, state!);
  }
}

final festivalGreetingProvider =
    NotifierProvider<FestivalGreetingNotifier, String?>(FestivalGreetingNotifier.new);

/// True once the cold-start splash is off the screen: an animation under it would
/// be over before anyone saw it.
class SplashGoneNotifier extends Notifier<bool> {
  @override
  bool build() => false;

  void set() => state = true;
}

final splashGoneProvider = NotifierProvider<SplashGoneNotifier, bool>(SplashGoneNotifier.new);
