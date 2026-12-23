// Every Manager screen, on an ordinary phone (360x740) and on a small one with
// large text (320x640 at 1.3), light and dark, inside the real app: bottom bar,
// back buttons, permissions and all. The small phone also gets long names and
// big amounts. Pictures and lint.txt go to test_screens/out/ (gitignored):
//
//   flutter test test_screens/phone_test.dart --update-goldens
//
// Not part of `flutter test` and not a regression gate.
import 'dart:typed_data';

import 'package:cross_file/cross_file.dart';
import 'package:deligro_manager/core/api.dart';
import 'package:deligro_manager/core/updates.dart';
import 'package:deligro_manager/data/auth_repository.dart';
import 'package:deligro_manager/data/manager_repository.dart';
import 'package:deligro_manager/data/weather_repository.dart';
import 'package:deligro_manager/features/marketing/request_decide_screen.dart';
import 'package:deligro_manager/features/orders/order_mini_map.dart';
import 'package:deligro_manager/models/account.dart';
import 'package:deligro_manager/models/customers.dart';
import 'package:deligro_manager/models/dashboard.dart';
import 'package:deligro_manager/models/manager_me.dart';
import 'package:deligro_manager/models/marketing.dart';
import 'package:deligro_manager/models/orders.dart';
import 'package:deligro_manager/models/outcome.dart';
import 'package:deligro_manager/models/payment_request.dart';
import 'package:deligro_manager/models/rider.dart';
import 'package:deligro_manager/models/stats.dart';
import 'package:deligro_manager/models/tickets.dart';
import 'package:deligro_manager/models/vendors.dart';
import 'package:deligro_manager/router.dart';
import 'package:deligro_manager/state/customers.dart';
import 'package:deligro_manager/state/dashboard.dart';
import 'package:deligro_manager/state/festival.dart';
import 'package:deligro_manager/state/marketing.dart';
import 'package:deligro_manager/state/offers.dart';
import 'package:deligro_manager/state/onboard_draft.dart';
import 'package:deligro_manager/state/prefs.dart';
import 'package:deligro_manager/state/providers.dart';
import 'package:deligro_manager/state/session.dart';
import 'package:deligro_manager/state/stats.dart';
import 'package:deligro_manager/theme/app_theme.dart';
import 'package:deligro_manager/widgets/document_picker.dart';
import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:latlong2/latlong.dart';
import 'package:mocktail/mocktail.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show AuthClientOptions, SupabaseClient;

import '../test/auth_test.dart' show meJson;
import '../test/fakes/fake_finance_repository.dart';
import '../test/fakes/fake_marketing_offers_customers.dart';
import '../test/fakes/fake_ops_repositories.dart';
import '../test/fakes/fake_orders_repository.dart';
import '../test/fakes/fake_rider_repositories.dart';
import '../test/fakes/fake_vendor_product_repositories.dart';
import '../test/festival_test.dart' show festivalJson;
import '../test/fixtures/fixtures.dart';
import '../test/stats_fixture.dart';
import 'harness.dart';

const _powers = [
  'manager.alerts.configure', 'manager.assign_rider', 'manager.audit.view_zone', 'manager.cash', //
  'manager.customers.contact', 'manager.customers.suspend', 'manager.customers.view', 'manager.exceptions.decide',
  'manager.finance.adjust', 'manager.finance.approve_payment', 'manager.finance.initiate_payment',
  'manager.finance.view', 'manager.live.view', 'manager.marketing.manage', 'manager.move_status',
  'manager.offers.manage', 'manager.orders.correct', 'manager.orders.escalate', 'manager.orders.view',
  'manager.products.adjust_stock', 'manager.products.bulk_menu', 'manager.products.moderate',
  'manager.products.replace_photo', 'manager.products.view', 'manager.reassign_rider', 'manager.reports.view',
  'manager.riders.onboard', 'manager.riders.status', 'manager.riders.view', 'manager.support.manage',
  'manager.vendors.onboard', 'manager.vendors.status', 'manager.vendors.view', 'manager.weather.manage',
];

/// A dish with every action on it.
final _product = fixtureProduct(patch: {
  'allowed': {
    'flag': true, 'hide': true, 'approve': true, 'reject': true, 'adjustStock': true, 'replacePhoto': true, //
  },
});

/// Names as long as real ones get, and amounts a busy zone reaches.
String _stretch(String s) {
  const names = {
    'Spice Hub': 'Shree Annapurna Family Restaurant & Sweets',
    'Green Leaf Cafe': 'Maa Danteshwari Pure Veg Bhojnalaya',
    'Paneer Tikka': 'Special Paneer Butter Masala Thali (Full)',
    'Asha Verma': 'Chandrashekhar Raghuvanshi',
    'Ravi Kumar': 'Venkatanarasimha Rajuvaripeta',
    'Vikram Sahu': 'Dhaneshwar Prasad Chandravanshi',
  };
  var out = s;
  names.forEach((a, b) => out = out.replaceAll('"$a"', '"$b"'));
  return out.replaceAllMapped(
    RegExp(
      r'"(amount|total|commission|customerPaid|netSales|deliveryFees|netPayable|foodGross|attributedSales|grossSales|'
      r'budget|spent|payable|discounts|discountGiven|orderTotal|expected|collected|vendorPayable|vendorNet|vendorDue|'
      r'unpaid|settled|salaryAmount|revenue|platform|pendingDeposit|orderValue|depositedToday|deposited|collectedToday|'
      r'sales|riderPayable|riderDue|recoverable|received|paidTotal|paidAmount|paid|lineTotal|freshNetPayable|'
      r'commissionThisPeriod|claimedAmount)": *(\d{2,6})(?=[,\s}])',
    ),
    (m) => '"${m[1]}": ${int.parse(m[2]!) * 137}',
  );
}

class _FixedMe extends ManagerMeNotifier {
  @override
  Future<ManagerMe?> build() async => ManagerMe.fromJson({
    ...meJson,
    'permissions': {for (final p in _powers) p: true},
  });
}

class _FailedMe extends ManagerMeNotifier {
  _FailedMe(this.error);
  final Object error;
  @override
  Future<ManagerMe?> build() async => throw error;
}

class _FixedDashboard extends DashboardNotifier {
  _FixedDashboard(this.big);
  final bool big;
  @override
  Future<DashboardData> build() async => DashboardData.fromJson({
    'today': '2026-10-21',
    'generatedAt': DateTime.now().toUtc().toIso8601String(),
    'order': [for (final f in FigureKey.values) f.key],
    'figures': {
      'todaysTotalSales': big ? 1864050 : 18640, 'totalSales': big ? 98284560 : 1284560, //
      'todaysOrders': 74, 'totalOrders': big ? 105231 : 5231, 'pendingOrders': 9, 'completedOrders': 5038,
      'cancelledOrders': 184, 'activeVendors': 42, 'onlineVendors': 31, 'activeRiders': 18, 'onlineRiders': 11,
      'ridersOnDelivery': 6, 'totalDeliveryFees': 142300, 'totalPlatformCommission': 186420,
      'vendorPaymentsDue': big ? 1264210 : 64210, 'riderPaymentsDue': null, 'pendingMarketingRequests': 3,
      'pendingSupportTickets': 2,
    },
    'unavailable': ['riderPaymentsDue'],
  });
}

class _FixedFestival extends FestivalNotifier {
  _FixedFestival(this.festival);
  final Festival? festival;
  @override
  Festival? build() => festival;
}

class _Auth extends Mock implements AuthRepository {}

class _Weather implements WeatherRepository {
  @override
  Future<List<ZoneWeatherRow>> list() async => [
    ZoneWeatherRow(
      zoneId: 'z-1',
      zoneName: 'Bemetara',
      level: 'rain',
      autoLevel: 'rain',
      autoCheckedAt: DateTime.utc(2026, 10, 27, 8),
    ),
    ZoneWeatherRow(
      zoneId: 'z-2',
      zoneName: 'Rajnandgaon Railway Colony',
      level: 'storm',
      autoLevel: 'heavy_rain',
      autoCheckedAt: DateTime.utc(2026, 10, 27, 8),
      manualLevel: 'storm',
      manualUntil: DateTime.utc(2026, 10, 27, 14),
      manualNote: 'Trees down on the station road',
    ),
  ];

  @override
  Future<Outcome<List<ZoneWeatherRow>>> set({
    required String zoneId,
    required String level,
    int? hours,
    String? note,
    required String clientActionId,
  }) async => Applied(await list());
}

class _Manager extends Mock implements ManagerRepository {
  @override
  Future<AppVersionInfo?> appVersion() async => null;
  @override
  Future<List<PermissionInfo>> permissions() async => const [
    PermissionInfo(key: 'manager.orders.view', label: 'Orders', offMeans: 'Hidden.', on: true, defaultOn: true),
    PermissionInfo(
      key: 'manager.finance.initiate_payment',
      label: 'Ask for a settlement or rider payout',
      offMeans: 'Cannot start a payment.',
      on: true,
      defaultOn: true,
    ),
    PermissionInfo(
      key: 'manager.finance.approve_payment',
      label: 'Approve payments',
      offMeans: 'Cannot mark a settlement or payout as paid.',
      on: false,
      defaultOn: false,
    ),
  ];
  @override
  Future<List<SessionInfo>> sessions() async => [
    SessionInfo(
      id: 's1',
      createdAt: DateTime.utc(2026, 10, 1),
      lastSeenAt: DateTime.utc(2026, 10, 21, 9),
      userAgent: 'Dart/3.13 (dart:io) deligro-manager-flutter/3',
      ip: '10.0.0.1',
      current: true,
    ),
    SessionInfo(
      id: 's2',
      createdAt: DateTime.utc(2026, 9, 1),
      lastSeenAt: DateTime.utc(2026, 10, 19, 9),
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36',
      ip: '2401:4900:1c5e:9d2f:88a1:2dff:fe31:77c4',
      current: false,
    ),
  ];
  @override
  Future<ActivityPage> activity({int page = 1, int pageSize = 50}) async => ActivityPage(
    items: [
      for (final (i, a) in const [
        ('order.reassign', 'Rider not responding'),
        ('payment_request.approve', null),
        ('vendor.document.reject', 'The photo is blurred and the licence number cannot be read'),
        ('rider.force_offline', 'Phone switched off'),
      ].indexed)
        ActivityItem(
          id: i,
          action: a.$1,
          entityType: a.$1.split('.').first,
          entityId: 'cd34ef56-0000-4000-8000-00000000000$i',
          reason: a.$2,
          createdAt: DateTime.utc(2026, 10, 21 - i, 9, 20),
        ),
    ],
    page: 1,
    hasMore: false,
  );
  @override
  Future<List<AlertKindPref>> notificationPrefs() async => const [
    AlertKindPref(kind: 'incident', en: 'Incidents', push: true, locked: true),
    AlertKindPref(kind: 'order_unassigned', en: 'Order has no rider', push: true),
    AlertKindPref(kind: 'delivery_failed', en: 'Delivery failed or came back to the shop', push: false),
  ];
}

const _order = 'cd34ef56-0000-4000-8000-000000000002';

void main() {
  setUpAll(() async {
    await initializeDateFormatting('en_IN');
    await loadFonts();
  });
  tearDown(() => fixtureEdit = null);

  void screens(String name, Future<void> Function(WidgetTester t, Shots shot, Variant v) body) {
    for (final v in wanted) {
      testWidgets('$name ${v.id}', (t) async {
        if (v.scale > 1) fixtureEdit = _stretch;
        t.view.physicalSize = v.size * 2;
        t.view.devicePixelRatio = 2;
        t.platformDispatcher.textScaleFactorTestValue = v.scale;
        addTearDown(t.view.reset);
        addTearDown(t.platformDispatcher.clearAllTestValues);
        final shot = Shots(t, v);
        await shot.run(() => body(t, shot, v));
      });
    }
  }

  /// The app itself, signed in (unless [out]), at [path].
  Future<GoRouter> app(
    WidgetTester t,
    Variant v, [
    String path = '/',
    List<Override> extra = const [],
    bool out = false,
    ManagerMeNotifier Function() me = _FixedMe.new,
    FakePaymentsRepository? payments,
    Festival? festival,
  ]) async {
    // A test harness outside test/, so the analyzer does not know it is one.
    // ignore: invalid_use_of_visible_for_testing_member
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    // Last pages (no cursor), so no load-more spinner keeps turning.
    final orders = OrderPage.fromJson(apiFixture('orders_list'));
    final vendors = VendorPage.fromJson(apiFixture('vendors_list'));
    final riders = RiderPage.fromJson(p5('riders_list'));
    final m = FakeMarketingRepository();
    m.requestPage = MarketingRequestPage(items: m.requestPage.items.take(2).toList(), counts: m.requestPage.counts);
    m.campaignPage = CampaignPage(items: m.campaignPage.items.take(2).toList(), counts: m.campaignPage.counts);
    final customers = FakeCustomersRepository();
    customers.page = CustomerPage(items: customers.page.items.take(2).toList());
    final container = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        prefsProvider.overrideWithValue(prefs),
        signedInProvider.overrideWithValue(!out),
        supabaseProvider.overrideWithValue(
          SupabaseClient('http://localhost:1', 'k', authOptions: const AuthClientOptions(autoRefreshToken: false)),
        ),
        managerMeProvider.overrideWith(me),
        managerRepoProvider.overrideWithValue(_Manager()),
        festivalProvider.overrideWith(() => _FixedFestival(festival)),
        dashboardProvider.overrideWith(() => _FixedDashboard(v.scale > 1)),
        statsProvider.overrideWith((_) async => StatsData.fromJson(statsJson())),
        ordersRepoProvider.overrideWithValue(
          FakeOrdersRepository(
            page: OrderPage(items: orders.items, counts: const QueueCounts(delayed: 2, unassigned: 1)),
          ),
        ),
        liveRepoProvider.overrideWithValue(FakeLiveRepository()),
        vendorsRepoProvider.overrideWithValue(
          FakeVendorsRepository(
            page: VendorPage(items: vendors.items, counts: vendors.counts),
          ),
        ),
        productsRepoProvider.overrideWithValue(FakeProductsRepository(detail: _product)),
        ridersRepoProvider.overrideWithValue(
          FakeRidersRepository(
            page: RiderPage(items: riders.items, counts: riders.counts),
          ),
        ),
        paymentsRepoProvider.overrideWithValue(payments ?? FakePaymentsRepository()),
        cashRepoProvider.overrideWithValue(FakeCashRepository()),
        exceptionsRepoProvider.overrideWithValue(FakeExceptionsRepository()),
        ticketsRepoProvider.overrideWithValue(
          FakeTicketsRepository(thread: TicketThread.fromJson(apiFixture('phase8/ticket_thread_v2'))),
        ),
        alertsRepoProvider.overrideWithValue(FakeAlertsRepository()),
        inboxRepoProvider.overrideWithValue(FakeInboxRepository()),
        auditRepoProvider.overrideWithValue(FakeAuditRepository()),
        financeRepoProvider.overrideWithValue(FakeFinanceRepository()),
        reportsRepoProvider.overrideWithValue(FakeReportsRepository()),
        marketingRepoProvider.overrideWithValue(m),
        offersRepoProvider.overrideWithValue(FakeOffersRepository()),
        customersRepoProvider.overrideWithValue(customers),
        weatherRepoProvider.overrideWithValue(_Weather()),
        currentLocationProvider.overrideWithValue((_) async => const LatLng(21.7151, 81.5338)),
        documentPickerProvider.overrideWithValue(
          (_) async => XFile.fromData(
            Uint8List.fromList(List.filled(64, 1)),
            name: 'fssai-licence-2026.jpg',
            path: 'fssai-licence-2026.jpg',
          ),
        ),
        // No network here: maps draw their pins on the plain map colour.
        mapTilesEnabledProvider.overrideWithValue(false),
        ...extra,
      ],
    );
    addTearDown(container.dispose);
    try {
      await container.read(managerMeProvider.future);
    } catch (_) {
      // The gate shows it.
    }
    final router = container.read(routerProvider);
    await t.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: Consumer(
          builder: (_, ref, _) {
            final f = ref.watch(festivalProvider);
            return MaterialApp.router(
              debugShowCheckedModeBanner: false,
              theme: buildTheme(v.b, f?.palette(v.b)),
              routerConfig: router,
            );
          },
        ),
      ),
    );
    await t.pump();
    if (path != '/') router.go(path);
    await t.pump(const Duration(milliseconds: 400));
    return router;
  }

  Future<void> tapKey(WidgetTester t, Shots shot, String key) async {
    await shot.settle();
    final f = find.byKey(Key(key));
    if (f.evaluate().isEmpty) {
      // A lazy list hasn't built it yet.
      await t.scrollUntilVisible(f, 300, scrollable: find
            .byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down)
            .hitTestable()
            .first);
    }
    await t.ensureVisible(f.first);
    await t.pump(const Duration(milliseconds: 400));
    await t.tap(find.byKey(Key(key)).first);
  }

  Future<void> tapText(WidgetTester t, Shots shot, Finder f) async {
    await shot.settle();
    await t.ensureVisible(f.first);
    await t.pump(const Duration(milliseconds: 400));
    await t.tap(f.first);
  }

  /// One screen, reached by its address, [pages] pictures down.
  void at(String name, String path, {int pages = 2}) => screens(name, (t, shot, v) async {
    await app(t, v, path);
    await shot(name, pages: pages);
  });

  /// One screen with something opened on it.
  void opened(String name, String path, List<String> keys, {int pages = 0}) => screens(name, (t, shot, v) async {
    await app(t, v, path);
    for (final k in keys) {
      await tapKey(t, shot, k);
    }
    await shot(name, pages: pages);
  });

  // ── Before the app ─────────────────────────────────────────────────────────

  screens('sign in', (t, shot, v) async {
    final auth = _Auth();
    when(() => auth.requestOtp(any())).thenAnswer((_) async => (devMode: false, devCode: null));
    when(() => auth.passwordLogin(any(), any())).thenThrow(ApiException(401, 'bad_credentials'));
    await app(t, v, '/login', [authRepoProvider.overrideWithValue(auth)], true);
    await shot('login');
    await t.enterText(find.byKey(const Key('login-mobile')), '9876543210');
    await t.enterText(find.byKey(const Key('login-password')), 'secret123');
    await tapKey(t, shot, 'login-submit');
    await shot('login-wrong');
    await tapText(t, shot, find.text('OTP'));
    await shot.settle();
    await t.enterText(find.byKey(const Key('otp-mobile')), '9876543210');
    await tapKey(t, shot, 'otp-send');
    await shot('login-otp');
    await tapText(t, shot, find.text('Email'));
    await shot('login-email');
  });

  screens('gate', (t, shot, v) async {
    await app(t, v, '/', [], false, () => _FailedMe(ApiException(403, 'forbidden')));
    await shot('not-manager');
    await t.pumpWidget(const SizedBox());
    await app(t, v, '/', [], false, () => _FailedMe(ApiException(500, 'server_error')));
    await shot('boot-failed');
  });

  screens('update', (t, shot, v) async {
    await app(t, v, '/', [
      updateProvider.overrideWith(
        () => _Update(
          const AppVersionInfo(
            updateAvailable: true,
            forceUpdate: true,
            latestVersionCode: 99,
            apkUrl: 'https://example.com/a.apk',
            notes: 'Faster orders list and a fix for the map.',
          ),
        ),
      ),
    ]);
    await shot('update-required');
  });

  // ── Tabs ───────────────────────────────────────────────────────────────────

  at('home', '/', pages: 3);
  screens('home festival', (t, shot, v) async {
    final festival = Festival.tryParse(festivalJson());
    await app(t, v, '/', [], false, _FixedMe.new, null, festival);
    await shot('home-festival');
    await tapText(t, shot, find.text('Orders').last);
    await shot('orders-festival');
  });
  at('stats', '/stats', pages: 6);

  at('orders', '/orders');
  opened('orders-filters', '/orders', ['orders-filters'], pages: 1);
  at('order', '/orders/$_order', pages: 3);
  opened('order-cancel', '/orders/$_order', ['action-cancel']);
  opened('order-advance', '/orders/$_order', ['action-advance']);
  opened('order-escalate', '/orders/$_order', ['action-escalate']);
  opened('order-note', '/orders/$_order', ['action-note']);
  opened('rider-picker', '/orders/$_order', ['action-reassign'], pages: 1);

  at('live', '/live');
  at('exceptions', '/live/exceptions');
  opened('exception-reject', '/live/exceptions', ['ex-reject-ex-1']);

  // ── Finance ────────────────────────────────────────────────────────────────

  at('finance', '/finance', pages: 3);
  at('vendor-dues', '/finance/vendor-dues');
  opened('initiate', '/finance/vendor-dues', ['initiate-v-1'], pages: 1);
  at('rider-dues', '/finance/rider-dues');
  at('rider-payouts', '/finance/rider-payouts');
  at('issues', '/finance/issues');
  at('reconciliation', '/finance/reconciliation');
  at('settlements', '/finance/settlements');
  at('settlement', '/finance/settlements/s-2', pages: 3);
  at('approvals', '/more/approvals');
  screens('approvals settlement', (t, shot, v) async {
    final page = PaymentRequestPage.fromJson(p6('payment_requests_settlement'));
    await app(t, v, '/more/approvals', [], false, _FixedMe.new, FakePaymentsRepository(page: page));
    await shot('approvals-settlement', pages: 1);
    await tapKey(t, shot, 'pr-approve-pr-9');
    await shot('approve-sheet', pages: 1);
  });
  opened('payment-reject', '/more/approvals', ['pr-reject-pr-1']);
  at('cash', '/more/cash');
  opened('cash-dispute', '/more/cash', ['deposit-dispute-cd-1']);
  opened('cash-disputes', '/more/cash', ['cash-tab-disputes']);
  at('reports', '/more/reports');
  at('report', '/more/reports/sales', pages: 1);
  opened('report-export', '/more/reports/sales', ['report-export']);

  // ── More ───────────────────────────────────────────────────────────────────

  at('more', '/more');
  at('profile', '/more/profile');
  at('permissions', '/more/profile/permissions', pages: 1);
  at('activity', '/more/profile/activity');
  at('sessions', '/more/profile/sessions');
  opened('sign-out-all', '/more/profile/sessions', ['sign-out-everywhere']);
  at('password', '/more/profile/password');
  at('notification-prefs', '/more/profile/notifications');
  at('privacy', '/more/privacy', pages: 3);
  at('settings', '/more/settings');
  at('thresholds', '/more/settings/alerts');
  at('weather', '/more/settings/weather');
  opened('weather-set', '/more/settings/weather', ['weather-set-z-1']);
  at('audit', '/more/audit');
  at('audit-entry', '/more/audit/1203');
  at('alerts', '/alerts');
  at('alert', '/alerts/al-1');
  at('inbox', '/inbox');

  at('support', '/more/support');
  at('support-metrics', '/more/support/metrics', pages: 3);
  screens('ticket', (t, shot, v) async {
    await app(t, v, '/more/tickets/t-1');
    await shot('ticket');
    await tapKey(t, shot, 'ticket-internal-toggle');
    await shot('ticket-internal');
    await tapText(t, shot, find.text('History'));
    await shot('ticket-history');
  });
  opened('ticket-status', '/more/tickets/t-1', ['ticket-status-menu']);

  // ── Shops, dishes, riders ──────────────────────────────────────────────────

  at('vendors', '/more/vendors');
  screens('vendor', (t, shot, v) async {
    await app(t, v, '/more/vendors/v-1');
    await shot('vendor', pages: 4);
    for (final tab
        in find.byType(Tab).evaluate().map((e) => (e.widget as Tab).text).whereType<String>().skip(1).toList()) {
      await tapText(t, shot, find.widgetWithText(Tab, tab));
      await shot('vendor-${tab.toLowerCase().replaceAll(' ', '-')}', pages: 1);
    }
  });
  opened('vendor-suspend', '/more/vendors/v-1', ['vendor-action-suspend']);
  screens('onboard', (t, shot, v) async {
    Future<void> next() async {
      await tapKey(t, shot, 'onboard-next');
      await shot.settle();
    }

    await app(t, v, '/more/vendors/new');
    await shot('onboard-shop');
    await t.enterText(find.byKey(const Key('onboard-shop-name')), 'Shree Annapurna Family Restaurant');
    await t.pump();
    await next();
    await t.enterText(find.byKey(const Key('onboard-owner-name')), 'Meena Sahu');
    await t.enterText(find.byKey(const Key('onboard-mobile')), '9812345678');
    await t.enterText(find.byKey(const Key('onboard-email')), 'meena@greenleaf.in');
    await t.pump();
    await shot('onboard-owner');
    await next();
    await t.enterText(find.byKey(const Key('onboard-address')), 'Gandhi Chowk, Bemetara');
    await tapKey(t, shot, 'onboard-use-location');
    await shot('onboard-location', pages: 2);
    await next();
    await shot('onboard-hours', pages: 1);
    await next();
    await tapKey(t, shot, 'onboard-doc-add-fssai');
    await shot('onboard-documents', pages: 1);
    await next();
    await shot('onboard-review', pages: 2);
  });

  at('products', '/more/products');
  opened('products-menu', '/more/products', ['products-menu']);
  at('product', '/more/products/p-1', pages: 3);
  opened('product-stock', '/more/products/p-1', ['product-action-stock']);
  opened('product-photo', '/more/products/p-1', ['product-action-replace-photo']);
  at('categories', '/more/products/categories');
  at('insights', '/more/products/insights', pages: 3);
  at('bulk', '/more/products/bulk');
  at('bulk-menu', '/more/products/bulk?mode=menu');
  at('restricted', '/more/products/restricted');
  at('image-reviews', '/more/products/image-reviews');

  at('riders', '/more/riders');
  screens('rider', (t, shot, v) async {
    await app(t, v, '/more/riders/r-1');
    await shot('rider', pages: 3);
    for (final tab
        in find.byType(Tab).evaluate().map((e) => (e.widget as Tab).text).whereType<String>().skip(1).toList()) {
      await tapText(t, shot, find.widgetWithText(Tab, tab));
      await shot('rider-${tab.toLowerCase().replaceAll(' ', '-')}', pages: 1);
    }
  });
  at('rider-ledger', '/more/riders/r-1/ledger');
  screens('rider onboard', (t, shot, v) async {
    await app(t, v, '/more/riders/new');
    await shot.settle();
    await t.enterText(find.byKey(const Key('rider-name')), 'Ravi Kumar');
    await t.enterText(find.byKey(const Key('rider-mobile')), '98765432');
    await shot('rider-onboard-1', pages: 1);
    await t.enterText(find.byKey(const Key('rider-mobile')), '9876543210');
    for (var i = 2; i <= 5; i++) {
      await tapKey(t, shot, 'onboard-next');
      await shot('rider-onboard-$i', pages: 1);
    }
  });

  // ── Growth ─────────────────────────────────────────────────────────────────

  at('marketing', '/more/marketing?status=pending');
  at('campaigns', '/more/marketing?tab=campaigns&state=active');
  at('request-new', '/more/marketing/requests/new');
  at('request', '/more/marketing/requests/mr-1', pages: 3);
  screens('request decide', (t, shot, v) async {
    await app(t, v, '/more/marketing');
    await shot.settle();
    rootNavigatorKey.currentState!.push(
      MaterialPageRoute<void>(
        builder: (_) => RequestDecideScreen(
          bundle: RequestBundle(
            request: MarketingRequest.fromJson(
              (p7('marketing_requests')['items'] as List).first as Map<String, dynamic>,
            ),
          ),
        ),
      ),
    );
    await shot('request-decide', pages: 2);
  });
  at('campaign-new', '/more/marketing/campaigns/new', pages: 3);
  at('campaign', '/more/marketing/campaigns/c-2', pages: 3);
  at('offers', '/more/offers');
  at('offer-new', '/more/offers/new', pages: 3);
  at('offer', '/more/offers/DIWALI50', pages: 3);
  at('customers', '/more/customers');
  at('customer', '/more/customers/c-1', pages: 3);
  opened('customer-suspend', '/more/customers/c-1', ['customer-suspend']);
  at('retention', '/more/customers/retention');
}

class _Update extends UpdateCheck {
  _Update(this.v);
  final AppVersionInfo v;
  @override
  Future<AppVersionInfo?> build() async => v;
}
