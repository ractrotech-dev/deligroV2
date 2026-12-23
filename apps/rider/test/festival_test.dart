// The festival theme (Developer → Festival themes) in the rider app: four
// colours and one small greeting, and nothing at all when no festival runs.
import 'dart:async';
import 'dart:convert';

import 'package:deligro_motion/deligro_motion.dart';
import 'package:deligro_rider/core/api.dart';
import 'package:deligro_rider/features/delivery/step_tracker.dart';
import 'package:deligro_rider/features/history/history_filters.dart';
import 'package:deligro_rider/models/insights.dart';
import 'package:deligro_rider/models/jobs.dart';
import 'package:deligro_rider/state/festival.dart';
import 'package:deligro_rider/state/prefs.dart';
import 'package:deligro_rider/state/providers.dart';
import 'package:deligro_rider/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'support/scale_app.dart';

List<Color> _others(AppColors c) => [
  c.bg, c.surface, c.surface2, c.ink, c.muted, c.line, c.green, c.greenSoft, //
  c.deal, c.dealSoft, c.onGreen, c.onDeal, c.pop, c.popInk, c.blue,
];

Future<({ProviderContainer container, SharedPreferences prefs, List<Uri> asked})> _store(
  Object? Function() answer, {
  Map<String, Object> saved = const {},
}) async {
  SharedPreferences.setMockInitialValues(saved);
  final prefs = await SharedPreferences.getInstance();
  final asked = <Uri>[];
  final client = MockClient((req) async {
    asked.add(req.url);
    final a = answer();
    if (a == null) return http.Response('{"error":"not_found"}', 404);
    return http.Response(jsonEncode(a), 200, headers: {'content-type': 'application/json'});
  });
  final supabase = SupabaseClient(
    'http://localhost:1',
    'test-key',
    httpClient: client,
    authOptions: const AuthClientOptions(autoRefreshToken: false),
  );
  addTearDown(() => unawaited(supabase.dispose()));
  final container = ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(prefs),
      apiProvider.overrideWithValue(ApiClient(supabase.auth, client: client)),
    ],
  );
  addTearDown(container.dispose);
  return (container: container, prefs: prefs, asked: asked);
}

void main() {
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  group('the theme', () {
    for (final b in Brightness.values) {
      testWidgets('${b.name}: a festival changes the four accent colours and nothing else', (_) async {
        final own = buildTheme(b);
        final p = Festival.tryParse(testFestival())!.palette(b);
        final festive = buildTheme(b, p);
        final a = own.extension<AppColors>()!;
        final f = festive.extension<AppColors>()!;
        expect([f.accent, f.accentSoft, f.accentInk, f.onAccent], [p.accent, p.accentSoft, p.accentInk, p.onAccent]);
        expect(_others(f), _others(a));
        expect(festive.colorScheme.surface, own.colorScheme.surface);
        expect(festive.colorScheme.outline, own.colorScheme.outline);
        expect(festive.scaffoldBackgroundColor, own.scaffoldBackgroundColor);
      });

      testWidgets('${b.name}: with no festival it is the same look as ever', (_) async {
        final own = b == Brightness.light ? AppColors.light : AppColors.dark;
        final t = buildTheme(b, null);
        expect(identical(t.extension<AppColors>(), own), isTrue);
        expect(t.colorScheme, buildTheme(b).colorScheme);
        expect(t.colorScheme.primary, own.accent);
      });
    }
  });

  group('the answer', () {
    test('asks for the rider app, shows it and keeps it for the next start', () async {
      final s = await _store(() => {'festival': testFestival()});
      expect(s.container.read(festivalProvider), isNull);
      await s.container.read(festivalProvider.notifier).refresh();
      expect(s.asked.single.path, '/api/festival');
      expect(s.asked.single.queryParameters, {'app': 'rider'});
      expect(s.container.read(festivalProvider)?.title, 'Happy Holi');
      expect(s.prefs.getString(festivalCacheKey), contains('Happy Holi'));
    });

    test('the kept answer is there from the first frame, also with no signal', () async {
      final s = await _store(() => null, saved: {festivalCacheKey: jsonEncode(testFestival())});
      expect(s.container.read(festivalProvider)?.id, 'holi');
      await s.container.read(festivalProvider.notifier).refresh();
      expect(s.container.read(festivalProvider)?.id, 'holi');
    });

    test('switched off by the team: gone, and forgotten', () async {
      final s = await _store(() => {'festival': null}, saved: {festivalCacheKey: jsonEncode(testFestival())});
      expect(s.container.read(festivalProvider), isNotNull);
      await s.container.read(festivalProvider.notifier).refresh();
      expect(s.container.read(festivalProvider), isNull);
      expect(s.prefs.getString(festivalCacheKey), 'null');
    });
  });

  group('the greeting on Home', () {
    final saved = {festivalCacheKey: jsonEncode(testFestival())};
    final greeting = find.byKey(const Key('festival-greeting'));

    Future<void> home(WidgetTester t, {required bool busy, required bool festival, required Matcher shows}) => runScaleCase(
      t,
      ScaleCase(
        'home',
        path: '/home',
        setup: (s) {
          s.world.empty = !busy;
          if (festival) s.prefs = saved;
        },
        act: (app) async {
          await app.reveal(greeting); // looks from the top down
          expect(greeting, shows);
        },
      ),
      Brightness.light,
      textScale: 1,
    );

    testWidgets('shows while the rider has nothing to carry', (t) => home(t, busy: false, festival: true, shows: findsOneWidget));
    testWidgets('never beside a delivery', (t) => home(t, busy: true, festival: true, shows: findsNothing));
    testWidgets('not there without a festival', (t) => home(t, busy: false, festival: false, shows: findsNothing));
  });

  group('motion', () {
    Widget host(Widget child, {bool still = false}) => MaterialApp(
      theme: buildTheme(Brightness.light),
      home: MediaQuery(
        data: MediaQueryData(size: const Size(360, 740), disableAnimations: still),
        child: Scaffold(body: SizedBox(width: 360, child: child)),
      ),
    );

    testWidgets('the step tracker glides to the new step, and jumps with animations off', (t) async {
      for (final still in [false, true]) {
        ScrollPosition at() => t.state<ScrollableState>(find.byType(Scrollable).first).position;
        await t.pumpWidget(host(StepTracker(key: ValueKey(still), status: RiderDeliveryStatus.accepted), still: still));
        await t.pumpAndSettle();
        final before = at().pixels;
        await t.pumpWidget(host(StepTracker(key: ValueKey(still), status: RiderDeliveryStatus.onTheWay), still: still));
        await t.pump();
        await t.pump(const Duration(milliseconds: 16));
        final early = at().pixels;
        await t.pumpAndSettle();
        expect(at().pixels, greaterThan(before));
        expect(early, still ? at().pixels : lessThan(at().pixels));
      }
    });

    testWidgets('History opens with the chosen chips in view', (t) async {
      t.view.physicalSize = const Size(360, 740);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      await t.pumpWidget(host(HistoryFilterBar(
        filter: const HistoryFilter(range: HistoryRange.month, outcome: HistoryOutcome.reassigned),
        onRange: (_) {},
        onOutcome: (_) {},
        onNotDelivered: () {},
      )));
      await t.pump();
      for (final words in ['This month', 'Reassigned']) {
        final r = t.getRect(find.text(words));
        expect(r.left, greaterThanOrEqualTo(0), reason: words);
        expect(r.right, lessThanOrEqualTo(360), reason: words);
      }
    });
  });
}
