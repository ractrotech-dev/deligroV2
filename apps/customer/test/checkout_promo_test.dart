// The promo preview: the basket goes with its sizes and add-ons, refusals say what
// to do, and a changed price keeps the code at the discount the server worked out.

import 'dart:convert';

import 'package:deligro_customer/core/api.dart';
import 'package:deligro_customer/core/errors.dart';
import 'package:deligro_customer/core/pricing.dart';
import 'package:deligro_customer/data/checkout_repository.dart';
import 'package:deligro_customer/data/order_repository.dart';
import 'package:deligro_customer/features/checkout/checkout_screen.dart';
import 'package:deligro_customer/models/address.dart';
import 'package:deligro_customer/models/order.dart';
import 'package:deligro_customer/models/restaurant.dart';
import 'package:deligro_customer/models/settings.dart';
import 'package:deligro_customer/state/cart.dart';
import 'package:deligro_customer/state/prefs.dart';
import 'package:deligro_customer/state/providers.dart';
import 'package:deligro_customer/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

const _large = '11111111-1111-4111-8111-111111111111';
const _cheese = '22222222-2222-4222-8222-222222222222';
const _plain = (menuItemId: 'e1', qty: 2, variantId: null, addonIds: <String>[]);
const _pizza = (menuItemId: 'e2', qty: 1, variantId: _large, addonIds: [_cheese]);

final _client = SupabaseClient(
  'http://localhost:1',
  'test-key',
  authOptions: const AuthClientOptions(autoRefreshToken: false),
);

void main() {
  test('sizes and add-ons go with the basket, and are left out of a plain dish', () async {
    late Map<String, dynamic> sent;
    final repo = CheckoutRepository(ApiClient(
      _client.auth,
      client: MockClient((req) async {
        expect(req.url.path, '/api/coupons/validate');
        sent = jsonDecode(req.body) as Map<String, dynamic>;
        return http.Response('{"ok":true,"code":"WELCOME60","discount":60}', 200, headers: {'content-type': 'application/json'});
      }),
    ));
    final r = await repo.validateCoupon('WELCOME60', 619, 'spice-hub', items: const [_plain, _pizza]);
    expect(r, (code: 'WELCOME60', discount: 60));
    expect(sent['items'], [
      {'menuItemId': 'e1', 'qty': 2},
      {
        'menuItemId': 'e2',
        'qty': 1,
        'variantId': _large,
        'addonIds': [_cheese],
      },
    ]);
  });

  test('a choice that is gone has its own words', () {
    expect(friendlyError('invalid_options'), 'One of your choices has changed. Remove the dish and add it again.');
  });

  group('at checkout', () {
    setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);
    setUp(() => SharedPreferences.setMockInitialValues({
          'deligro-cart': jsonEncode({
            'slug': 'spice-hub',
            'restaurantName': 'Spice Hub',
            'lines': [
              {'itemId': 'e1', 'name': 'Chicken Biryani', 'price': 190, 'qty': 2, 'veg': false},
              {
                'itemId': 'e2',
                'name': 'Pizza',
                'price': 239,
                'qty': 1,
                'veg': true,
                'variantId': _large,
                'addonIds': [_cheese],
                'options': 'Large · Extra cheese',
              },
            ],
          }),
        }));

    Future<(_Checkout, _Orders)> open(WidgetTester tester) async {
      tester.view.physicalSize = const Size(1080, 6000);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final prefs = await SharedPreferences.getInstance();
      final api = ApiClient(_client.auth);
      final checkout = _Checkout(api);
      final orders = _Orders(_client, api);
      await tester.pumpWidget(ProviderScope(
        overrides: [
          prefsProvider.overrideWithValue(prefs),
          supabaseProvider.overrideWithValue(_client),
          userIdProvider.overrideWithValue('u1'),
          settingsProvider.overrideWith((_) async => _settings),
          restaurantProvider.overrideWith((_, _) async => _shop),
          addressesProvider.overrideWith(_Addresses.new),
          checkoutRepoProvider.overrideWithValue(checkout),
          orderRepoProvider.overrideWithValue(orders),
        ],
        child: MaterialApp(theme: buildTheme(Brightness.light), home: const CheckoutScreen()),
      ));
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      return (checkout, orders);
    }

    Future<void> apply(WidgetTester tester) async {
      await tester.enterText(find.widgetWithText(TextField, 'Promo code'), 'welcome60');
      await tester.pump();
      await tester.tap(find.text('Apply'));
      await tester.pump(const Duration(milliseconds: 500));
    }

    Future<void> leave(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 6));
    }

    testWidgets('Apply sends the chosen size and add-ons', (tester) async {
      final (checkout, _) = await open(tester);
      await apply(tester);
      expect(checkout.items!.map((i) => (i.menuItemId, i.qty, i.variantId, i.addonIds.join())), [
        ('e1', 2, null, ''),
        ('e2', 1, _large, _cheese),
      ]);
      expect(find.text('₹60 off your food'), findsOneWidget);
      await leave(tester);
    });

    testWidgets('a code typed but not applied is applied before the order goes', (tester) async {
      final (_, orders) = await open(tester);
      await tester.enterText(find.widgetWithText(TextField, 'Promo code'), 'welcome60');
      await tester.pump();
      await tester.tap(find.textContaining('Place order'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(orders.placed, isEmpty);
      expect(find.text('₹60 off your food'), findsOneWidget);
      await tester.tap(find.textContaining('Place order'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(orders.placed.single.coupon, 'WELCOME60');
      await leave(tester);
    });

    testWidgets('a refused code holds the order once, not for ever', (tester) async {
      final (checkout, orders) = await open(tester);
      checkout.refusal = ApiException(400, 'expired');
      await tester.enterText(find.widgetWithText(TextField, 'Promo code'), 'old10');
      await tester.pump();
      await tester.tap(find.textContaining('Place order'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(orders.placed, isEmpty);
      await tester.tap(find.textContaining('Place order'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(orders.placed.single.coupon, isNull);
      await leave(tester);
    });

    testWidgets('a choice that has gone says to add the dish again', (tester) async {
      final (checkout, _) = await open(tester);
      checkout.refusal = ApiException(400, 'invalid_options');
      await apply(tester);
      expect(find.text('One of your choices has changed. Remove the dish and add it again.'), findsOneWidget);
      await leave(tester);
    });

    testWidgets("a code's own minimum is the amount shown when the order is refused", (tester) async {
      final (_, orders) = await open(tester);
      orders.answers.add(ApiException(400, 'coupon_min_order', body: const {'minOrder': 700}));
      await apply(tester);
      await tester.tap(find.textContaining('Place order'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(find.text('Spend ₹700 on food to use this code.'), findsOneWidget);
      await leave(tester);
    });

    testWidgets('a changed price updates the basket and keeps the code', (tester) async {
      final (_, orders) = await open(tester);
      orders.answers.add(ApiException(409, 'total_changed', body: const {
        'bill': {'subtotal': 669, 'deliveryFee': 0, 'taxes': 30, 'tip': 0, 'discount': 65, 'total': 634},
        'fees': {'deliveryFee': 29, 'taxRate': 0.05, 'freeDeliveryThreshold': 499, 'minOrder': 0},
        'lines': [
          {'itemId': 'e1', 'variantId': null, 'addonIds': <String>[], 'price': 200},
          {
            'itemId': 'e2',
            'variantId': _large,
            'addonIds': [_cheese],
            'price': 269,
          },
        ],
      }));
      await apply(tester);
      await tester.tap(find.textContaining('Place order'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(find.byKey(const Key('total-changed')), findsOneWidget);
      await tester.tap(find.text('Not now'));
      await tester.pump(const Duration(milliseconds: 500));

      final cart = ProviderScope.containerOf(tester.element(find.byType(CheckoutScreen))).read(cartProvider);
      expect(cart.lines.map((l) => l.price), [200, 269]);
      expect(cart.subtotal, 669);
      // The page now shows the bill the dialog asked about, with the code still on it.
      expect(find.text('₹65 off your food'), findsOneWidget);
      expect(find.textContaining('apply the code again'), findsNothing);
      // 5% on 669 - 65 = 604 is 30, the same as the server's.
      expect(find.text('Place order · ₹634'), findsOneWidget);

      await tester.tap(find.text('Place order · ₹634'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(orders.placed.last, (coupon: 'WELCOME60', total: 634));
      await leave(tester);
    });

    testWidgets('an answer without prices still asks, and leaves the basket alone', (tester) async {
      final (_, orders) = await open(tester);
      orders.answers.add(ApiException(409, 'total_changed', body: const {
        'bill': {'subtotal': 619, 'deliveryFee': 39, 'taxes': 31, 'tip': 0, 'discount': 0, 'total': 689},
      }));
      await tester.tap(find.textContaining('Place order'));
      await tester.pump(const Duration(milliseconds: 500));
      expect(find.byKey(const Key('total-changed')), findsOneWidget);
      await tester.tap(find.byKey(const Key('total-changed-place')));
      await tester.pump(const Duration(milliseconds: 500));
      expect(orders.placed.last.total, 689);
      await leave(tester);
    });
  });
}

class _Checkout extends CheckoutRepository {
  _Checkout(super.api);
  List<({String menuItemId, int qty, String? variantId, List<String> addonIds})>? items;
  ApiException? refusal;

  @override
  Future<Serviceability> serviceability(String slug, double lat, double lng) async => const Serviceability('in_range', 1.2, 25, null);
  @override
  Future<PaymentRules> paymentRules(String slug) async => const PaymentRules(true, false, 0);
  @override
  Future<({String code, int discount})> validateCoupon(
    String code,
    int subtotal,
    String slug, {
    List<({String menuItemId, int qty, String? variantId, List<String> addonIds})>? items,
  }) async {
    this.items = items;
    if (refusal != null) throw refusal!;
    return (code: code, discount: 60);
  }
}

class _Orders extends OrderRepository {
  _Orders(super.db, super.api);
  final placed = <({String? coupon, int? total})>[];
  final answers = <ApiException>[];

  @override
  Future<Order> place({
    required String restaurantSlug,
    required List<({String itemId, int qty, String? variantId, List<String> addonIds})> lines,
    required String addressLabel,
    required String addressLine,
    double? lat,
    double? lng,
    required int tip,
    required String paymentMethod,
    String? couponCode,
    required String idempotencyKey,
    String? instructions,
    int? expectedTotal,
    int walletPoints = 0,
  }) async {
    placed.add((coupon: couponCode, total: expectedTotal));
    // Never a real order: what was sent, and what is shown, is the point.
    throw answers.isNotEmpty ? answers.removeAt(0) : ApiException(400, 'invalid_items');
  }
}

class _Addresses extends AddressesNotifier {
  @override
  Future<List<SavedAddress>> build() async => const [
        SavedAddress(id: 'a1', label: 'Home', line: 'House 12, Station Road, Bemetara', lat: 21.7157, lng: 81.5335, isDefault: true),
      ];
}

final _shop = Restaurant.fromRow({
  'id': 'r1',
  'slug': 'spice-hub',
  'name': 'Spice Hub',
  'is_open': true,
  'cuisines': ['North Indian'],
  'eta_min': 25,
  'eta_max': 35,
  'lat': 21.716,
  'lng': 81.534,
  'menu_items': <Map<String, dynamic>>[],
});

const _settings = PlatformSettings(
  charges: ChargesConfig(deliveryFee: 29, taxRate: 0.05, freeDeliveryThreshold: 499),
  minOrder: 0,
  acceptingOrders: true,
  maintenanceMessage: '',
  featureOnlinePayment: false,
  deliveryRadiusKm: 25,
  supportPhone: '+919999999999',
  supportEmail: 'support@deligro.app',
  supportWhatsapp: '919999999999',
  featureGrocery: true,
  featurePickDrop: false,
  featurePharmacy: false,
);
