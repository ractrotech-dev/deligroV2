import 'package:deligro_motion/deligro_motion.dart' show SystemBars;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/location_service.dart';
import 'core/push.dart';
import 'core/push_routes.dart' show pendingPushProvider;
import 'core/ring.dart';
import 'core/update_check.dart';
import 'router.dart';
import 'state/festival.dart';
import 'state/prefs.dart';
import 'state/providers.dart';
import 'state/support.dart' show inboxProvider;
import 'state/user_data.dart' show userDataGuardProvider;
import 'theme/app_theme.dart';
import 'widgets/splash.dart';

class RiderApp extends ConsumerStatefulWidget {
  const RiderApp({super.key});

  @override
  ConsumerState<RiderApp> createState() => _RiderAppState();
}

class _RiderAppState extends ConsumerState<RiderApp> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      PushService(
        ref.read(supabaseProvider).auth,
        ref.read(apiProvider),
        ref.read(routerProvider),
        ref.read(ringChannelProvider),
        ref.read(pendingPushProvider),
        onForeground: () => ref.invalidate(inboxProvider),
      ).start();
      ref.read(festivalProvider.notifier).refresh();
      _openFromRing();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    ref.read(festivalProvider.notifier).refresh();
    _openFromRing();
  }

  /// A tap on the ringing notification opens the app; take it to the offer
  /// (held past the gate on a cold start: see [openFromRing]).
  Future<void> _openFromRing() async {
    if (!mounted) return;
    await openFromRing(
      ref.read(ringChannelProvider),
      ref.read(routerProvider),
      pending: ref.read(pendingPushProvider),
      uid: () => ref.read(supabaseProvider).auth.currentUser?.id,
    );
  }

  @override
  Widget build(BuildContext context) {
    // Alive for the whole session: it stops sharing on sign-out, and starts it
    // again for a rider who is still online when the app opens.
    ref.watch(locationServiceProvider);
    // Also for the whole session: on sign-out it clears what the rider left
    // on the phone (state/user_data.dart).
    ref.watch(userDataGuardProvider);
    final festival = ref.watch(festivalProvider);
    return MaterialApp.router(
      title: 'Deligro Rider',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(Brightness.light, festival?.light),
      darkTheme: buildTheme(Brightness.dark, festival?.dark),
      themeMode: ref.watch(themeModeProvider),
      routerConfig: ref.watch(routerProvider),
      builder: (context, child) => SystemBars(
        child: SplashOverlay(
          child: UpdateGate(
            navigatorKey: rootNavigatorKey,
            child: child ?? const SizedBox.shrink(),
          ),
        ),
      ),
    );
  }
}
