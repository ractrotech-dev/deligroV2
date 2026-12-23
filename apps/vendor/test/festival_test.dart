import 'dart:convert';

import 'package:deligro_motion/deligro_motion.dart';
import 'package:deligro_partner/core/api.dart';
import 'package:deligro_partner/features/orders/order_card.dart';
import 'package:deligro_partner/features/orders/orders_screen.dart';
import 'package:deligro_partner/models/dashboard.dart';
import 'package:deligro_partner/router.dart';
import 'package:deligro_partner/state/dashboard.dart';
import 'package:deligro_partner/state/festival.dart';
import 'package:deligro_partner/state/orders.dart';
import 'package:deligro_partner/state/prefs.dart';
import 'package:deligro_partner/state/providers.dart';
import 'package:deligro_partner/theme/app_theme.dart';
import 'package:deligro_partner/widgets/entrance.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'dashboard_test.dart' show FixedDashboard, dashboardJson;
import 'support/fakes.dart';

class _Api extends Mock implements ApiClient {}

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  group('the running festival', () {
    late _Api api;
    late SharedPreferences prefs;

    Future<ProviderContainer> start(Map<String, Object> saved) async {
      SharedPreferences.setMockInitialValues(saved);
      prefs = await SharedPreferences.getInstance();
      final c = ProviderContainer(
        overrides: [prefsProvider.overrideWithValue(prefs), apiProvider.overrideWithValue(api)],
      );
      addTearDown(c.dispose);
      return c;
    }

    void answer(Object? festival) =>
        when(() => api.get(any(), query: any(named: 'query'))).thenAnswer((_) async => {'festival': festival});

    setUp(() => api = _Api());

    testWidgets('is asked for as the partner app and kept on the phone', (t) async {
      answer(festivalJson());
      final c = await start({});
      expect(c.read(festivalProvider), isNull);
      await t.pump();
      expect(c.read(festivalProvider)?.title, 'Happy Diwali');
      verify(() => api.get('/api/festival', query: {'app': 'partner'})).called(1);
      expect(jsonDecode(prefs.getString(festivalCacheKey)!)['id'], 'f1');
    });

    testWidgets('shows from the first frame, and survives no connection', (t) async {
      when(() => api.get(any(), query: any(named: 'query'))).thenThrow(ApiException(0, 'network'));
      final c = await start({festivalCacheKey: jsonEncode(festivalJson())});
      expect(c.read(festivalProvider)?.title, 'Happy Diwali');
      await t.pump();
      expect(c.read(festivalProvider)?.title, 'Happy Diwali');
    });

    testWidgets('ended on the server: the look and the saved copy go', (t) async {
      answer(null);
      final c = await start({festivalCacheKey: jsonEncode(festivalJson())});
      c.read(festivalProvider);
      await t.pump();
      expect(c.read(festivalProvider), isNull);
      expect(prefs.getString(festivalCacheKey), isNull);
    });

    testWidgets('is asked for again when the app comes back', (t) async {
      answer(null);
      final c = await start({});
      c.listen(festivalProvider, (_, _) {});
      await t.pump();
      answer(festivalJson());
      for (final s in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        t.binding.handleAppLifecycleStateChanged(s);
      }
      await t.pump();
      expect(c.read(festivalProvider)?.title, 'Happy Diwali');
    });
  });

  test('a festival changes the four accent colours and nothing that carries a meaning', () {
    final f = Festival.tryParse(festivalJson())!;
    for (final b in Brightness.values) {
      final own = b == Brightness.light ? AppColors.light : AppColors.dark;
      final plain = buildTheme(b).extension<AppColors>()!;
      expect(plain, same(own));
      final c = buildTheme(b, f.palette(b)).extension<AppColors>()!;
      expect(
        [c.accent, c.accentSoft, c.accentInk, c.onAccent],
        [f.palette(b).accent, f.palette(b).accentSoft, f.palette(b).accentInk, f.palette(b).onAccent],
      );
      List<Color> rest(AppColors c) => [
        c.bg, c.surface, c.surface2, c.ink, c.muted, c.line, c.green, c.greenSoft, c.deal, c.dealSoft, c.pop, //
        c.popInk, c.blue, c.onGreen, c.onDeal, c.star, c.veg, c.nonVeg,
      ];
      expect(rest(c), rest(own));
    }
  });

  group('screens', () {
    late MockOrdersRepo repo;
    setUp(() {
      repo = MockOrdersRepo();
      when(repo.board).thenAnswer((_) async => fakeBoard());
    });

    Future<void> home(WidgetTester t, {Festival? festival}) => pumpPartner(
      t,
      router: (ref) => ref.watch(routerProvider),
      overrides: [
        ...ordersOverrides(repo),
        dashboardProvider.overrideWith(() => FixedDashboard(Dashboard.fromJson(dashboardJson()))),
      ],
      festival: festival,
    );

    testPartner('Home greets during a festival, above the shop, with nothing drifting over it', (t) async {
      await home(t, festival: Festival.tryParse(festivalJson()));
      await t.pumpAndSettle();
      expect(find.text('Happy Diwali'), findsOneWidget);
      expect(find.byType(FestivalLayer), findsNothing);
      expect(
        t.getTopLeft(find.byType(FestivalBanner)).dy,
        lessThan(t.getTopLeft(find.textContaining('orders today')).dy),
      );
    });

    testPartner('Home without one has no banner', (t) async {
      await home(t);
      await t.pumpAndSettle();
      expect(find.byType(FestivalBanner), findsNothing);
    });

    testPartner('an order arriving comes in without moving the rows still there', (t) async {
      await pumpPartner(t, child: const OrdersScreen(), overrides: ordersOverrides(repo));
      await t.pumpAndSettle();
      expect(find.byType(OrderCard), findsWidgets);
      final board = fakeBoard();
      final late_ = fakeOrder('99999999-0000-0000-0000-000000000009', name: 'Late Comer', minutesAgo: 0);
      when(repo.board).thenAnswer((_) async => [late_, ...board]);
      final c = ProviderScope.containerOf(t.element(find.byType(OrdersScreen)));
      await c.read(boardProvider.notifier).refresh();
      await t.pump();
      // Its text is there, whole, from the first frame.
      expect(find.textContaining('Late Comer'), findsOneWidget);
      await t.pumpAndSettle();
      expect(find.textContaining('Late Comer'), findsOneWidget);
    });
  });

  testWidgets('a row fades in once, not again after a scroll', (t) async {
    final e = Entrances();
    final all = <FadeRise>[];
    Widget row(String id, int i) {
      final w = e.row(id, i, const SizedBox());
      all.add(w as FadeRise);
      return w;
    }

    await t.pumpWidget(Column(children: [row('a', 0), row('b', 1), row('z', 9)]));
    expect(all.map((w) => w.index), [0, 1, 99]);
    await t.pump();
    all.clear();
    row('new', 0);
    row('a', 1);
    expect(all.map((w) => w.index), [0, 99]);
    await t.pumpAndSettle();
  });

  testWidgets('with reduced motion a row is simply there', (t) async {
    await t.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(disableAnimations: true),
        child: Directionality(textDirection: TextDirection.ltr, child: Entrances().row('a', 0, const Text('here'))),
      ),
    );
    expect(t.hasRunningAnimations, isFalse);
    expect(find.text('here'), findsOneWidget);
  });
}
