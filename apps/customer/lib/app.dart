import 'package:deligro_motion/deligro_motion.dart' show SystemBars;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import 'core/push.dart';
import 'router.dart';
import 'state/festival.dart';
import 'state/prefs.dart';
import 'state/providers.dart';
import 'theme/app_theme.dart';
import 'widgets/splash.dart';

class DeligroApp extends ConsumerStatefulWidget {
  const DeligroApp({super.key});

  @override
  ConsumerState<DeligroApp> createState() => _DeligroAppState();
}

class _DeligroAppState extends ConsumerState<DeligroApp> with WidgetsBindingObserver {
  void _reloadFeatures() => ref.read(customerFeaturesProvider.notifier).reload();

  void _reloadFestival() => ref.read(festivalProvider.notifier).refresh();

  /// Back from the background: Admin may have changed a switch meanwhile, or a
  /// festival may have started or ended.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    _reloadFeatures();
    _reloadFestival();
    ref.invalidate(activeOrderProvider);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _reloadFeatures();
    _reloadFestival();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      PushService(
        ref.read(supabaseProvider).auth,
        ref.read(accountRepoProvider),
        ref.read(routerProvider),
      ).start();
      _checkForUpdate();
    });
  }

  /// `/api/app-version` — admins publish the APK in Admin → Settings.
  Future<void> _checkForUpdate() async {
    final v = await ref.read(accountRepoProvider).appVersion();
    final ctx = rootNavigatorKey.currentContext;
    if (v == null || !v.updateAvailable || v.apkUrl.isEmpty || ctx == null || !ctx.mounted) return;
    await showDialog<void>(
      context: ctx,
      barrierDismissible: !v.forceUpdate,
      builder: (dialog) => PopScope(
        canPop: !v.forceUpdate,
        child: AlertDialog(
          title: Text(v.forceUpdate ? 'Update required' : 'Update available'),
          content: Text(v.notes.isNotEmpty
              ? v.notes
              : 'A new version of Deligro is ready. Update to keep ordering smoothly.'),
          actions: [
            if (!v.forceUpdate)
              TextButton(onPressed: () => Navigator.pop(dialog), child: const Text('Later')),
            FilledButton(
              onPressed: () => launchUrl(Uri.parse(v.apkUrl), mode: LaunchMode.externalApplication),
              child: const Text('Update'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // A different person (or none): different switches.
    ref.listen(userIdProvider, (_, _) => _reloadFeatures());
    final festival = ref.watch(festivalProvider);
    return MaterialApp.router(
      title: 'Deligro',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(Brightness.light, festival?.light),
      darkTheme: buildTheme(Brightness.dark, festival?.dark),
      themeMode: ref.watch(themeModeProvider),
      routerConfig: ref.watch(routerProvider),
      builder: (context, child) => SystemBars(
        child: SplashOverlay(
          onGone: () => ref.read(splashGoneProvider.notifier).set(),
          child: child ?? const SizedBox.shrink(),
        ),
      ),
    );
  }
}
