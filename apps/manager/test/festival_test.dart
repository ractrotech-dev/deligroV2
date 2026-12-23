import 'dart:convert';

import 'package:deligro_motion/deligro_motion.dart';
import 'package:deligro_manager/core/api.dart';
import 'package:deligro_manager/features/home/home_screen.dart';
import 'package:deligro_manager/features/orders/order_labels.dart';
import 'package:deligro_manager/models/dashboard.dart';
import 'package:deligro_manager/models/manager_me.dart';
import 'package:deligro_manager/models/orders.dart';
import 'package:deligro_manager/state/dashboard.dart';
import 'package:deligro_manager/state/festival.dart';
import 'package:deligro_manager/state/prefs.dart';
import 'package:deligro_manager/state/providers.dart';
import 'package:deligro_manager/state/session.dart';
import 'package:deligro_manager/theme/app_theme.dart';
import 'package:deligro_manager/widgets/entrance.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'auth_test.dart' show meJson;
import 'helpers.dart';

class _Api extends Mock implements ApiClient {}

/// A running festival as `/api/festival` sends it.
Map<String, dynamic> festivalJson({String title = 'Happy Diwali', Duration left = const Duration(days: 2)}) => {
  'id': 'f1',
  'name': 'Diwali',
  'startsAt': DateTime.now().toUtc().subtract(const Duration(days: 1)).toIso8601String(),
  'endsAt': DateTime.now().toUtc().add(left).toIso8601String(),
  'greeting': {'title': title, 'subtitle': 'Light up the evening with a feast'},
  'motion': 'lanterns',
  'motif': 'lamp',
  'intensity': 'full',
  'light': {
    'accent': '#d98a00',
    'accentSoft': '#fdf1d6',
    'accentInk': '#7e4a00',
    'onAccent': '#291600',
    'bannerFrom': '#3d1c5e',
    'bannerTo': '#8a2f5c',
    'onBanner': '#fff3d6',
  },
  'dark': {
    'accent': '#ffc04a',
    'accentSoft': '#46330f',
    'accentInk': '#ffd07a',
    'onAccent': '#291600',
    'bannerFrom': '#35184f',
    'bannerTo': '#73274d',
    'onBanner': '#fff3d6',
  },
};

class _Fixed extends FestivalNotifier {
  _Fixed(this.festival);
  final Festival? festival;
  @override
  Festival? build() => festival;
}

class _Me extends ManagerMeNotifier {
  @override
  Future<ManagerMe?> build() async => ManagerMe.fromJson(meJson);
}

class _Dashboard extends DashboardNotifier {
  @override
  Future<DashboardData> build() async => DashboardData.fromJson({
    'today': '2026-10-21',
    'generatedAt': '2026-10-21T09:30:00.000Z',
    'order': ['todaysOrders', 'pendingOrders'],
    'figures': {'todaysOrders': 74, 'pendingOrders': 9},
    'unavailable': <String>[],
  });
}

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

    testWidgets('is asked for as the manager app and kept on the phone', (t) async {
      answer(festivalJson());
      final c = await start({});
      expect(c.read(festivalProvider), isNull);
      await t.pump();
      expect(c.read(festivalProvider)?.title, 'Happy Diwali');
      verify(() => api.get('/api/festival', query: {'app': 'manager'})).called(1);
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
      expect(prefs.getString(festivalCacheKey), 'null');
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
        c.popInk, c.blue, c.violet,
      ];
      expect(rest(c), rest(own));
    }
  });

  test('every order status and payment can be read on a card, light and dark', () {
    double contrast(Color a, Color b) {
      final l = [a.computeLuminance(), b.computeLuminance()]..sort();
      return (l[1] + .05) / (l[0] + .05);
    }

    for (final c in [AppColors.light, AppColors.dark]) {
      for (final s in OrderStatus.values) {
        expect(contrast(statusColor(c, s), c.surface), greaterThan(4.5), reason: s.name);
      }
      for (final s in PaymentStatus.values) {
        expect(contrast(paymentColor(c, Payment(status: s)), c.surface), greaterThan(4.5), reason: s.name);
      }
    }
  });

  group('screens', () {
    Future<void> home(WidgetTester t, {Festival? festival}) async {
      await t.pumpWidget(
        await themed(
          const HomeScreen(),
          overrides: [
            managerMeProvider.overrideWith(_Me.new),
            dashboardProvider.overrideWith(_Dashboard.new),
            festivalProvider.overrideWith(() => _Fixed(festival)),
          ],
        ),
      );
      await t.pumpAndSettle();
    }

    testWidgets('Home greets during a festival, above the figures, with nothing drifting over it', (t) async {
      await home(t, festival: Festival.tryParse(festivalJson()));
      expect(find.text('Happy Diwali'), findsOneWidget);
      expect(find.byType(FestivalLayer), findsNothing);
      expect(
        t.getTopLeft(find.byType(FestivalBanner)).dy,
        lessThan(t.getTopLeft(find.byKey(const Key('figure-todaysOrders'))).dy),
      );
    });

    testWidgets('Home without one has no banner', (t) async {
      await home(t);
      expect(find.byType(FestivalBanner), findsNothing);
      expect(find.byKey(const Key('figure-todaysOrders')), findsOneWidget);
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
