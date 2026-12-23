import 'dart:convert';

import 'package:deligro_customer/core/api.dart';
import 'package:deligro_customer/features/home/home_screen.dart';
import 'package:deligro_customer/models/banner.dart';
import 'package:deligro_customer/models/order.dart';
import 'package:deligro_customer/models/restaurant.dart';
import 'package:deligro_customer/models/settings.dart';
import 'package:deligro_customer/models/weather.dart';
import 'package:deligro_customer/state/festival.dart';
import 'package:deligro_customer/state/prefs.dart';
import 'package:deligro_customer/state/providers.dart';
import 'package:deligro_customer/theme/app_theme.dart';
import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

Map<String, dynamic> _festival({String id = 'ny', int endsIn = 1}) => {
      'id': id,
      'key': 'new-year',
      'name': 'New Year',
      'startsAt': DateTime.now().subtract(const Duration(days: 2)).toUtc().toIso8601String(),
      'endsAt': DateTime.now().add(Duration(days: endsIn)).toUtc().toIso8601String(),
      'greeting': {'title': 'Happy New Year', 'subtitle': 'Start the year with good food'},
      'motion': 'sparkle',
      'motif': 'star',
      'intensity': 'calm',
      for (final mode in ['light', 'dark'])
        mode: {
          'accent': '#4a3fb5', 'accentSoft': '#eae8fb', 'accentInk': '#3f35a0', 'onAccent': '#ffffff',
          'bannerFrom': '#241e66', 'bannerTo': '#5b3fa8', 'onBanner': '#ffffff',
        },
    };

final _client = SupabaseClient('http://localhost:1', 'test-key', authOptions: const AuthClientOptions(autoRefreshToken: false));

/// Answers `/api/festival` with [body], or fails when it is null.
class _Api extends ApiClient {
  _Api(this.body) : super(_client.auth);
  Map<String, dynamic>? body;
  final asked = <String>[];

  @override
  Future<Map<String, dynamic>> get(String path, {Map<String, String>? query}) async {
    asked.add('$path $query');
    return body ?? (throw ApiException(0, 'network'));
  }
}

late SharedPreferences _prefs;

ProviderContainer _container(_Api api) {
  final c = ProviderContainer(overrides: [
    prefsProvider.overrideWithValue(_prefs),
    apiProvider.overrideWithValue(api),
  ]);
  addTearDown(c.dispose);
  c.listen(festivalProvider, (_, _) {});
  return c;
}

Future<void> _home(WidgetTester tester, {bool still = false}) async {
  tester.view.physicalSize = const Size(1080, 2340);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  final order = Order.fromRow({
    'id': '3be2e4c7-46d6-4415-98a5-9b341acf17b9', 'status': 'on_the_way', 'total': 200,
    'created_at': DateTime.now().toUtc().toIso8601String(),
    'order_items': <Object>[], 'restaurants': {'slug': 's', 'name': 'Spice Hub'},
  });
  await tester.pumpWidget(ProviderScope(
    overrides: [
      prefsProvider.overrideWithValue(_prefs),
      supabaseProvider.overrideWithValue(_client),
      apiProvider.overrideWithValue(_Api({'festival': _festival()})),
      userIdProvider.overrideWithValue('u1'),
      restaurantsProvider.overrideWith((_) async => <Restaurant>[]),
      settingsProvider.overrideWith((_) async => PlatformSettings.defaults),
      weatherNowProvider.overrideWith((_) async => [const ZoneWeather(zoneName: 'Bemetara', level: 'heavy_rain', extraMinutes: 20)]),
      homeBannersProvider.overrideWith((_) async => <PromoBanner>[]),
      categoryImagesProvider.overrideWith((_) async => const {}),
      activeOrderProvider.overrideWith((_) async => order),
    ],
    child: MaterialApp(
      theme: buildTheme(Brightness.light),
      builder: (context, child) =>
          MediaQuery(data: MediaQuery.of(context).copyWith(disableAnimations: still), child: child!),
      home: const HomeScreen(),
    ),
  ));
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

ProviderContainer _of(WidgetTester tester) => ProviderScope.containerOf(tester.element(find.byType(HomeScreen)));

Future<void> _close(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(seconds: 6));
}

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  setUp(() async {
    FestivalLayer.resetPlayed();
    SharedPreferences.setMockInitialValues({});
    _prefs = await SharedPreferences.getInstance();
  });

  group('the running festival', () {
    test('is asked for this app, shown and kept on the phone', () async {
      final api = _Api({'festival': _festival()});
      final c = _container(api);
      expect(c.read(festivalProvider), isNull);
      await c.read(festivalProvider.notifier).refresh();
      expect(api.asked.single, '/api/festival {app: customer}');
      expect(c.read(festivalProvider)?.title, 'Happy New Year');
      expect(_prefs.getString('festival'), isNotNull);

      // The next start: right from the first frame, before any answer.
      expect(_container(_Api(null)).read(festivalProvider)?.id, 'ny');
    });

    test('stays when the phone is offline, goes when Deligro stops it', () async {
      final api = _Api({'festival': _festival()});
      final c = _container(api);
      await c.read(festivalProvider.notifier).refresh();
      api.body = null;
      await c.read(festivalProvider.notifier).refresh();
      expect(c.read(festivalProvider)?.id, 'ny');
      api.body = {'festival': null};
      await c.read(festivalProvider.notifier).refresh();
      expect(c.read(festivalProvider), isNull);
      expect(_container(_Api(null)).read(festivalProvider), isNull);
    });

    test('a kept one that has ended is not shown', () async {
      await _prefs.setString('festival', jsonEncode(_festival(endsIn: -1)));
      expect(_container(_Api(null)).read(festivalProvider), isNull);
    });
  });

  group('the theme', () {
    testWidgets('no festival is exactly the normal palette', (_) async {
      expect(buildTheme(Brightness.light).extension<AppColors>(), same(AppColors.light));
      expect(buildTheme(Brightness.dark).extension<AppColors>(), same(AppColors.dark));
    });

    testWidgets('a festival changes the four accent colours and nothing else', (_) async {
      final p = Festival.tryParse(_festival())!.light;
      for (final (b, base) in [(Brightness.light, AppColors.light), (Brightness.dark, AppColors.dark)]) {
        final theme = buildTheme(b, p);
        final c = theme.extension<AppColors>()!;
        expect([c.accent, c.accentSoft, c.accentInk, c.onAccent], [p.accent, p.accentSoft, p.accentInk, p.onAccent]);
        expect(theme.colorScheme.primary, p.accent);
        List<Color> rest(AppColors x) => [
              x.bg, x.surface, x.surface2, x.ink, x.muted, x.line, x.green, x.greenSoft, x.deal, x.dealSoft,
              x.pop, x.popInk, x.blue, x.onGreen, x.onDeal, x.onMedia, x.scrim,
            ];
        expect(rest(c), rest(base));
      }
    });
  });

  group('Home', () {
    setUp(() => _prefs.setString('festival', jsonEncode(_festival())));

    testWidgets('greets below the weather and the live order, above the feed', (tester) async {
      await _home(tester);
      double top(Finder f) => tester.getTopLeft(f).dy;
      final banner = top(find.text('Happy New Year'));
      expect(banner, greaterThan(top(find.byKey(const Key('weather-banner')))));
      expect(banner, greaterThan(top(find.text('Spice Hub'))));
      expect(banner, lessThan(top(find.text('Categories'))));
      await _close(tester);
    });

    testWidgets('closing the greeting closes it for the day only', (tester) async {
      await _home(tester);
      await tester.tap(find.descendant(of: find.byType(TownHeader), matching: find.byIcon(Icons.close_rounded)));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.byType(TownHeader), findsNothing);
      await _close(tester);

      // Opened again today.
      await _home(tester);
      expect(find.byType(TownHeader), findsNothing);
      await _close(tester);

      // Closed yesterday.
      await _prefs.setString('festival-closed', 'ny 2020-1-1');
      await _home(tester);
      expect(find.byType(TownHeader), findsOneWidget);
      await _close(tester);
    });

    testWidgets('the animation waits for the splash, plays once and ends', (tester) async {
      const layer = Key('festival-layer');
      await _home(tester);
      expect(find.byKey(layer), findsNothing);
      _of(tester).read(splashGoneProvider.notifier).set();
      await tester.pump();
      expect(find.byKey(layer), findsOneWidget);
      await tester.pump(const Duration(seconds: 9));
      await tester.pump();
      expect(find.byKey(layer), findsNothing);
      await _close(tester);

      await _home(tester);
      _of(tester).read(splashGoneProvider.notifier).set();
      await tester.pump();
      expect(find.byKey(layer), findsNothing);
      await _close(tester);
    });

    testWidgets('the town reaches up to the status bar, and goes when it is closed', (tester) async {
      Color page() => tester.widget<Scaffold>(find.byType(Scaffold).first).backgroundColor!;
      await _home(tester);
      final sky = TownScene.of(Festival.tryParse(_festival())!, Brightness.light).sky.first;
      expect(page(), sky);
      expect(tester.widget<SliverAppBar>(find.byType(SliverAppBar)).backgroundColor, sky);
      await tester.tap(find.byTooltip('Close greeting'));
      await tester.pump();
      expect(page(), AppColors.light.bg);
      expect(tester.widget<SliverAppBar>(find.byType(SliverAppBar)).backgroundColor, isNull);
      await _close(tester);
    });

    testWidgets('no animation when the phone asks for less motion; the greeting stays', (tester) async {
      await _home(tester, still: true);
      _of(tester).read(splashGoneProvider.notifier).set();
      await tester.pump();
      expect(find.byKey(const Key('festival-layer')), findsNothing);
      expect(find.byType(TownHeader), findsOneWidget);
      await _close(tester);
    });
  });
}
