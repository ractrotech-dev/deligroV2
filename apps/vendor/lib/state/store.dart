import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/store_repository.dart';
import '../models/store.dart';
import 'providers.dart';

final storeRepoProvider = Provider((ref) => StoreRepository(ref.watch(apiProvider)));

/// The shop's storefront and whether it is open, for the Store screen and the
/// switch on Home. Reloaded when the vendor switches shop, and every minute while
/// the app is in front: opening hours open and close the shop by the clock.
class StoreNotifier extends AsyncNotifier<StoreState> {
  @override
  Future<StoreState> build() {
    ref.watch(activeShopSlugProvider);
    final timer = Timer.periodic(const Duration(minutes: 1), (_) {
      final life = WidgetsBinding.instance.lifecycleState;
      if (life == null || life == AppLifecycleState.resumed) refresh();
    });
    final life = AppLifecycleListener(onResume: refresh);
    ref.onDispose(() {
      timer.cancel();
      life.dispose();
    });
    return ref.read(storeRepoProvider).load();
  }

  Future<void> refresh() async {
    try {
      state = AsyncData(await ref.read(storeRepoProvider).load());
    } catch (e, st) {
      if (state.value == null) state = AsyncError(e, st);
    }
  }

  /// Applies a write's returned storefront without a second round trip.
  void adopt(StoreInfo store) {
    final s = state.value;
    if (s != null) state = AsyncData(s.withStore(store));
  }
}

final storeProvider = AsyncNotifierProvider.autoDispose<StoreNotifier, StoreState>(StoreNotifier.new);
