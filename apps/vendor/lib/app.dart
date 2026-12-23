import 'package:deligro_motion/deligro_motion.dart' show SystemBars;
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/ring.dart';
import 'router.dart';
import 'state/festival.dart';
import 'state/prefs.dart';
import 'state/providers.dart';
import 'theme/app_theme.dart';
import 'widgets/splash.dart';

class PartnerApp extends ConsumerWidget {
  const PartnerApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Signed out on this phone: nothing here should keep ringing.
    ref.listen(signedInProvider, (was, now) {
      if (was == true && !now) ref.read(boardRingerProvider.notifier).stopAll();
    });
    final festival = ref.watch(festivalProvider);
    return MaterialApp.router(
      title: 'Deligro Partner',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(Brightness.light, festival?.light),
      darkTheme: buildTheme(Brightness.dark, festival?.dark),
      themeMode: ref.watch(themeModeProvider),
      locale: const Locale('en', 'IN'),
      supportedLocales: const [Locale('en', 'IN')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      routerConfig: ref.watch(routerProvider),
      builder: (context, child) => SystemBars(child: SplashOverlay(child: child ?? const SizedBox.shrink())),
    );
  }
}
