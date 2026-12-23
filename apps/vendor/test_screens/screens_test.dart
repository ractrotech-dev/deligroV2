// Pictures of every Partner screen with sample data, for looking at the layout
// without a signed-in shop. Not part of `flutter test` (it lives outside
// test/). Writes PNGs and lint.txt to test_screens/out/ (gitignored):
//
//   flutter test test_screens/screens_test.dart --update-goldens
import 'package:deligro_motion/deligro_motion.dart' show Festival;
import 'package:deligro_partner/core/api.dart';
import 'package:deligro_partner/core/ring.dart';
import 'package:deligro_partner/data/auth_repository.dart';
import 'package:deligro_partner/data/bulk_repository.dart';
import 'package:deligro_partner/features/auth/boot_screen.dart';
import 'package:deligro_partner/features/auth/login_screen.dart';
import 'package:deligro_partner/features/auth/no_shop_screen.dart';
import 'package:deligro_partner/features/more/not_found_screen.dart';
import 'package:deligro_partner/features/orders/order_actions.dart';
import 'package:deligro_partner/features/orders/order_detail_screen.dart';
import 'package:deligro_partner/features/products/bulk_upload_screen.dart';
import 'package:deligro_partner/features/reports/analytics_view.dart';
import 'package:deligro_partner/features/shell/shop_switcher.dart';
import 'package:deligro_partner/models/analytics.dart';
import 'package:deligro_partner/models/dashboard.dart';
import 'package:deligro_partner/models/growth.dart';
import 'package:deligro_partner/models/menu.dart';
import 'package:deligro_partner/models/money.dart';
import 'package:deligro_partner/models/order.dart';
import 'package:deligro_partner/models/store.dart';
import 'package:deligro_partner/router.dart';
import 'package:deligro_partner/state/dashboard.dart';
import 'package:deligro_partner/state/growth.dart';
import 'package:deligro_partner/state/menu.dart';
import 'package:deligro_partner/state/money.dart';
import 'package:deligro_partner/state/providers.dart';
import 'package:deligro_partner/state/store.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mocktail/mocktail.dart';

import '../test/analytics_test.dart' show analyticsJson;
import '../test/dashboard_test.dart' show FixedDashboard, dashboardJson;
import '../test/growth_test.dart' show MockGrowthRepo, marketingJson;
import '../test/money_test.dart' show MockMoneyRepo;
import '../test/products_test.dart' show MockMenuRepo;
import '../test/store_test.dart' show MockStoreRepo, storeJson, storeState;
import '../test/support/fakes.dart';
import 'data.dart';
import 'harness.dart';

class _Auth extends Mock implements AuthRepository {}

class _Bulk extends Mock implements BulkRepository {}

class _Ring extends RingChannel {
  @override
  Future<RingSetup?> setup() async =>
      const RingSetup(notifications: true, fullScreen: false, batteryUnrestricted: false, manufacturer: 'Xiaomi');
}

const _new = 'aa11aa11-0000-0000-0000-000000000001';

void main() {
  setUpAll(() async {
    registerFallbackValue(const ReportQuery(from: '', to: ''));
    await loadFonts();
  });

  late MockOrdersRepo orders;
  late MockStoreRepo store;
  late MockMenuRepo menu;
  late MockMoneyRepo money;
  late MockGrowthRepo growth;

  setUp(() {
    orders = MockOrdersRepo();
    store = MockStoreRepo();
    menu = MockMenuRepo();
    money = MockMoneyRepo();
    growth = MockGrowthRepo();
    when(orders.board)
        .thenAnswer((_) async => [VendorOrder.fromJson(stressOrder(_new, minutesAgo: 2)), ...fakeBoard().skip(1)]);
    when(
      () => orders.history(
        kind: any(named: 'kind'),
        range: any(named: 'range'),
        date: any(named: 'date'),
        search: any(named: 'search'),
        limit: any(named: 'limit'),
        offset: any(named: 'offset'),
      ),
    ).thenAnswer(
      (_) async => (
        orders: [
          VendorOrder.fromJson(
            stressOrder('ff66ff66-0000-0000-0000-000000000006', status: 'delivered', minutesAgo: 300)
              ..['invoiceNo'] = 'INV/2026-27/00042',
          ),
          fakeOrder('ab12ab12-0000-0000-0000-000000000007', status: 'delivered', name: 'Sunil Rao', minutesAgo: 1500),
        ],
        total: 120,
      ),
    );
    when(store.load)
        .thenAnswer((_) async => StoreState.fromJson(storeState(store: storeJson(busy: 20)..['name'] = longShop)));
    when(menu.load).thenAnswer((_) async => Menu.fromJson(bigMenu()));
    when(money.payments).thenAnswer((_) async => Payments.fromJson(bigPayments()));
    when(() => money.statement(any())).thenAnswer((_) async => Statement.fromJson(statementJson()));
    when(() => money.report(any())).thenAnswer((_) async => SalesReport.fromJson(bigReport()));
    when(growth.offers).thenAnswer((_) async => OffersState.fromJson(bigOffers()));
    when(() => growth.reviews(days: any(named: 'days'))).thenAnswer((_) async => ReviewsState.fromJson(bigReviews()));
    when(growth.marketing).thenAnswer(
      (_) async => [
        MarketingRequest.fromJson(
          marketingJson('in_progress')..['title'] = 'Festive banner on the customer home screen for the whole week',
        ),
        MarketingRequest.fromJson({
          ...marketingJson('rejected'),
          'id': 'bb22',
          'title': 'Featured spot',
          'kind': 'featured',
        }),
      ],
    );
    when(growth.tickets).thenAnswer(
      (_) async => [
        Ticket.fromJson(threadJson()['ticket'] as Map<String, dynamic>),
        Ticket.fromJson({
          'id': 't2',
          'number': 9,
          'category': 'orders',
          'subject': 'Rider late',
          'status': 'resolved',
          'updatedAt': '2026-10-20T08:00:00Z',
        }),
      ],
    );
    when(() => growth.ticket(any())).thenAnswer((_) async => TicketThread.fromJson(threadJson()));
    when(() => growth.inbox(before: any(named: 'before'))).thenAnswer((_) async => Inbox.fromJson(bigInbox()));
  });

  List<Override> all({Map<String, dynamic>? dash}) => [
    ...ordersOverrides(orders, me: bigMe()),
    dashboardProvider.overrideWith(() => FixedDashboard(Dashboard.fromJson(dash ?? bigDashboard()))),
    analyticsProvider.overrideWith((ref, q) async => Analytics.fromJson(analyticsJson())),
    storeRepoProvider.overrideWithValue(store),
    menuRepoProvider.overrideWithValue(menu),
    moneyRepoProvider.overrideWithValue(money),
    growthRepoProvider.overrideWithValue(growth),
    ringChannelProvider.overrideWithValue(_Ring()),
  ];

  /// [body] once per phone.
  void screens(String name, Future<void> Function(WidgetTester t, Shots shot, Variant v) body) {
    for (final v in wanted) {
      testPartner('$name ${v.id}', (t) async {
        final shot = Shots(t, v);
        await shot.run(() => body(t, shot, v));
      });
    }
  }

  /// The app itself, at [path].
  Future<GoRouter> app(
    WidgetTester t,
    Variant v, [
    String? path,
    Map<String, dynamic>? dash,
    bool popup = false,
    Festival? festival,
  ]) async {
    final c = await pumpPartner(
      t,
      router: (ref) => ref.watch(routerProvider),
      overrides: all(dash: dash),
      b: v.b,
      scale: v.scale,
      size: v.size,
      dpr: 2,
      incomingPopup: popup,
      festival: festival,
    );
    final r = c.read(routerProvider);
    await t.pump(const Duration(milliseconds: 300));
    if (path != null) path.startsWith('/more/') || path.split('/').length > 2 ? r.push(path) : r.go(path);
    return r;
  }

  Future<void> widget(WidgetTester t, Variant v, Widget child, [List<Override> extra = const []]) =>
      pumpPartner(t, child: child, overrides: [...all(), ...extra], b: v.b, scale: v.scale, size: v.size, dpr: 2);

  screens('sign in', (t, shot, v) async {
    final auth = _Auth();
    when(() => auth.requestOtp(any())).thenAnswer((_) async => (devMode: false, devCode: null));
    when(() => auth.verifyOtp(any(), any())).thenThrow(ApiException(400, 'invalid_code'));
    when(() => auth.passwordLogin(any(), any()))
        .thenThrow(ApiException(429, 'rate_limited', body: {'retryAfter': 5400}));
    await widget(t, v, const LoginScreen(), [authRepoProvider.overrideWithValue(auth)]);
    await shot('login-otp');
    await t.enterText(find.byType(TextField).first, '9876543210');
    await t.pump();
    await t.tap(find.text('Get OTP'));
    await shot('login-code');
    await t.enterText(find.byType(TextField).first, '123456');
    await shot('login-code-wrong');
    await t.tap(find.text('Change number'));
    await shot.settle();
    await t.tap(find.text('Password'));
    await shot.settle();
    await t.enterText(find.byType(TextField).first, '9876543210');
    await t.enterText(find.byType(TextField).last, 'secret');
    await t.pump();
    await t.tap(find.text('Sign in'));
    await shot('login-password');
  });

  screens('gate', (t, shot, v) async {
    await widget(t, v, const NoShopScreen());
    await shot('no-shop');
    await t.pumpWidget(const SizedBox());
    await widget(t, v, const BootScreen());
    await shot('boot');
    await t.pumpWidget(const SizedBox());
    await widget(t, v, const NotFoundScreen());
    await shot('not-found');
  });

  screens('home', (t, shot, v) async {
    await app(t, v);
    await shot('home', pages: 3);
  });

  screens('home festival', (t, shot, v) async {
    await app(t, v, null, null, false, Festival.tryParse(festivalJson()));
    await shot('home-festival');
    await t.tap(find.text('Orders').last);
    await shot('orders-festival');
  });

  screens('home ordinary', (t, shot, v) async {
    await app(t, v, null, dashboardJson(paymentDue: -120));
    await shot('home-ordinary', pages: 3);
  });

  screens('home closed', (t, shot, v) async {
    when(store.load)
        .thenAnswer((_) async => StoreState.fromJson(storeState(store: storeJson(isOpen: false, status: 'closed'))));
    await app(t, v, null, dashboardJson());
    await shot('home-closed');
  });

  screens('home holiday', (t, shot, v) async {
    when(store.load).thenAnswer((_) async => StoreState.fromJson(storeState(store: storeJson(status: 'holiday'))));
    await app(t, v, null, dashboardJson());
    await shot('home-holiday');
    await t.tap(find.byKey(const Key('shop-open-switch')));
    await shot('home-holiday-says');
  });

  screens('close sheet', (t, shot, v) async {
    await app(t, v, null, dashboardJson());
    await shot.settle();
    await t.tap(find.byKey(const Key('shop-open-switch')));
    await shot('close-sheet');
  });

  screens('home loading and failed', (t, shot, v) async {
    await pumpPartner(
      t,
      router: (ref) => ref.watch(routerProvider),
      overrides: [for (final o in all()) o],
      b: v.b,
      scale: v.scale,
      size: v.size,
      dpr: 2,
    );
    await shot.settle();
    await t.tap(find.byType(ShopSwitcher));
    await shot('shop-switcher');
  });

  screens('incoming', (t, shot, v) async {
    await app(t, v, null, null, true);
    await shot('incoming');
  });

  screens('orders', (t, shot, v) async {
    await app(t, v, '/orders');
    await shot('orders-live', pages: 1);
    await t.tap(find.text('Past'));
    await shot('orders-past', pages: 1);
  });

  screens('orders empty', (t, shot, v) async {
    when(orders.board).thenAnswer((_) async => []);
    await app(t, v, '/orders');
    await shot('orders-empty');
  });

  for (final (name, json) in <(String, Map<String, dynamic> Function())>[
    ('new', () => stressOrder(_new, minutesAgo: 2)),
    (
      'wait',
      () =>
          stressOrder(_new)
            ..['createdAt'] = DateTime.now().subtract(const Duration(seconds: 3)).toUtc().toIso8601String(),
    ),
    ('accepted', () => stressOrder(_new, status: 'kitchen', minutesAgo: 9)),
    (
      'preparing-late',
      () => stressOrder(_new, status: 'kitchen', minutesAgo: 44, preparingAt: DateTime.now().toUtc().toIso8601String()),
    ),
    ('ready', () => stressOrder(_new, status: 'ready', minutesAgo: 25, rider: 'Chandrashekhar Venkataraman')),
    ('delivered', () => stressOrder(_new, status: 'delivered', minutesAgo: 70)..['invoiceNo'] = 'INV/2026-27/00042'),
    (
      'cancelled',
      () => stressOrder(_new, status: 'cancelled', minutesAgo: 70)
        ..['cancellationReason'] = "We're too busy to take this order right now",
    ),
  ]) {
    screens('order $name', (t, shot, v) async {
      when(() => orders.detail(_new)).thenAnswer((_) async => VendorOrder.fromJson(json()));
      await widget(t, v, const OrderDetailScreen(orderId: _new));
      await shot('order-$name', pages: name == 'new' || name == 'ready' || name == 'cancelled' ? 3 : 0);
      if (name == 'delivered') {
        await t.tap(find.byTooltip('Invoice & receipt'));
        await shot('order-documents');
      }
    });
  }

  screens('accept and reject', (t, shot, v) async {
    await widget(
      t,
      v,
      Builder(
        builder: (context) => Scaffold(
          body: Column(
            children: [
              const SizedBox(height: 60),
              TextButton(onPressed: () => showAcceptSheet(context, defaultMinutes: 25), child: const Text('A')),
              TextButton(onPressed: () => showRejectSheet(context), child: const Text('R')),
            ],
          ),
        ),
      ),
    );
    await t.tap(find.text('A'));
    await shot('accept-sheet');
    await t.tapAt(const Offset(10, 10));
    await shot.settle();
    await t.tap(find.text('R'));
    await shot('reject-sheet');
    await t.ensureVisible(find.text('Something else'));
    await t.tap(find.text('Something else'));
    await shot('reject-sheet-other');
  });

  screens('products', (t, shot, v) async {
    await app(t, v, '/more/products');
    await shot('products', pages: 2);
  });

  screens('products best selling', (t, shot, v) async {
    await app(t, v, '/more/products');
    await shot.settle();
    await t.tap(find.byType(PopupMenuButton<String>));
    await shot('products-menu');
    await t.tap(find.text('Best selling'));
    await shot('products-best');
    await t.tap(find.byTooltip('Search'));
    await shot('products-search');
  });

  screens('products empty', (t, shot, v) async {
    when(menu.load).thenAnswer((_) async => Menu.fromJson({...bigMenu(), 'items': [], 'categories': []}));
    await app(t, v, '/more/products');
    await shot('products-empty');
  });

  screens('product editor', (t, shot, v) async {
    await app(t, v, '/more/products/p3');
    await shot('product-edit', pages: 5);
  });

  screens('product new', (t, shot, v) async {
    await app(t, v, '/more/products/new');
    await shot('product-new', pages: 3);
  });

  screens('reorder', (t, shot, v) async {
    await app(t, v, '/more/products/reorder');
    await shot('reorder');
  });

  screens('bulk upload', (t, shot, v) async {
    await widget(t, v, const BulkUploadScreen(), [bulkRepoProvider.overrideWithValue(_Bulk())]);
    await shot('bulk', pages: 2);
  });

  screens('store', (t, shot, v) async {
    await app(t, v, '/more/store');
    await shot('store', pages: 4);
  });

  screens('store closed', (t, shot, v) async {
    when(
      store.load,
    ).thenAnswer((_) async => StoreState.fromJson(storeState(store: storeJson(status: 'holiday')..['holidays'] = [])));
    await app(t, v, '/more/store');
    await shot('store-holiday');
  });

  screens('store edit', (t, shot, v) async {
    await app(t, v, '/more/store/edit');
    await shot('store-edit', pages: 3);
  });

  screens('offers', (t, shot, v) async {
    await app(t, v, '/more/offers');
    await shot('offers', pages: 3);
  });

  screens('offer editor', (t, shot, v) async {
    await app(t, v, '/more/offers/new');
    await shot('offer-new', pages: 4);
  });

  screens('marketing', (t, shot, v) async {
    await app(t, v, '/more/marketing');
    await shot('marketing', pages: 2);
  });

  screens('marketing detail', (t, shot, v) async {
    await app(t, v, '/more/marketing/aa11aa11-0000-0000-0000-000000000001');
    await shot('marketing-detail', pages: 1);
  });

  screens('marketing new', (t, shot, v) async {
    await app(t, v, '/more/marketing/new');
    await shot('marketing-new', pages: 2);
  });

  screens('analytics', (t, shot, v) async {
    await app(t, v, '/reports');
    await shot('analytics', pages: 4);
  });

  screens('sales report', (t, shot, v) async {
    await app(t, v, '/reports');
    await shot.settle();
    await t.tap(find.text('Sales report'));
    await shot('sales-report', pages: 3);
  });

  screens('payments', (t, shot, v) async {
    await app(t, v, '/payments');
    await shot('payments', pages: 4);
    await t.tap(find.textContaining('Unpaid · '));
    await shot('payments-unpaid');
  });

  screens('statement', (t, shot, v) async {
    await app(t, v, '/payments/s1');
    await shot('statement', pages: 3);
  });

  screens('reviews', (t, shot, v) async {
    await app(t, v, '/more/reviews');
    await shot('reviews', pages: 4);
    await t.tap(find.text('Customers').first);
    await shot('customers', pages: 2);
  });

  screens('invoices', (t, shot, v) async {
    await app(t, v, '/more/invoices');
    await shot('invoices');
  });

  screens('support', (t, shot, v) async {
    await app(t, v, '/more/support');
    await shot('support', pages: 1);
  });

  screens('support new', (t, shot, v) async {
    await app(t, v, '/more/support/new');
    await shot('support-new', pages: 2);
  });

  screens('support thread', (t, shot, v) async {
    await app(t, v, '/more/support/t1');
    await shot('support-thread', pages: 1);
  });

  screens('notifications', (t, shot, v) async {
    await app(t, v, '/more/notifications');
    await shot('notifications', pages: 1);
  });

  screens('more', (t, shot, v) async {
    await app(t, v, '/more');
    await shot('more', pages: 1);
  });

  screens('settings', (t, shot, v) async {
    await app(t, v, '/more/settings');
    await shot('settings', pages: 1);
    await t.ensureVisible(find.text('Sign out'));
    await t.tap(find.text('Sign out'));
    await shot('sign-out');
  });

  screens('privacy', (t, shot, v) async {
    await app(t, v, '/more/privacy');
    await shot('privacy', pages: 3);
  });
}
