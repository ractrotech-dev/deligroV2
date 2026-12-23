// Sample data that is hard on a layout: long shop and dish names, big amounts,
// every badge and state at once.
import 'package:deligro_partner/models/vendor_me.dart';

import '../test/dashboard_test.dart' show dashboardJson;
import '../test/money_test.dart' show paymentsJson, reportJson;
import '../test/growth_test.dart' show offersJson, reviewsJson, inboxJson;
import '../test/products_test.dart' show itemJson;
import '../test/support/fakes.dart';

const longShop = 'Shri Annapurna Pure Veg Family Restaurant & Sweets, Station Road';
const longDish = 'Special Paneer Butter Masala with Butter Naan and Jeera Rice Combo';

VendorMe bigMe() => VendorMe(
  profileId: 'u1',
  fullName: 'Chandrashekhar Venkataraman Iyer',
  phone: '+919876543210',
  role: 'restaurant',
  shops: const [
    Shop(id: 's1', slug: 'spice-hub', name: longShop, isOpen: true, prepMinutes: 20),
    Shop(id: 's2', slug: 'chai-point', name: 'Chai Point', isOpen: false),
  ],
  activeSlug: 'spice-hub',
  features: allVendorFeatures,
);

Map<String, dynamic> bigDashboard() => dashboardJson()
  ..['sales'] = {'today': 1245075, 'yesterday': 21116, 'total': 128324780, 'thisMonth': 62000, 'lastMonth': 152542}
  ..['live'] = {'new': 128, 'accepted': 88, 'preparing': 43, 'ready': 112, 'outForDelivery': 94}
  ..['money'] = {
    'totalEarnings': 104248600,
    'paidOrders': 48210,
    'unpaidOrders': 1296,
    'partlyPaidOrders': 14,
    'paymentDue': 2865075,
  }
  ..['marketing'] = {'available': true, 'pending': 2, 'approved': 1, 'inProgress': 3, 'completed': 12, 'rejected': 4};

Map<String, dynamic> stressOrder(
  String id, {
  String status = 'placed',
  String? preparingAt,
  String? rider,
  int minutesAgo = 2,
  List<Map<String, dynamic>>? events,
}) {
  String at(int m) => DateTime.now().subtract(Duration(minutes: m)).toIso8601String();
  return fakeOrderJson(
      id,
      status: status,
      preparingAt: preparingAt,
      rider: rider,
      minutesAgo: minutesAgo,
      name: 'Chandrashekhar Venkataraman Iyer',
      events:
          events ??
          [
            {'kind': 'status', 'to': 'placed', 'by': 'customer', 'at': at(minutesAgo)},
            if (status != 'placed')
              {'kind': 'status', 'from': 'placed', 'to': 'kitchen', 'by': 'you', 'at': at(minutesAgo - 1)},
            if (preparingAt != null || status != 'placed' && status != 'kitchen')
              {'kind': 'preparing', 'from': 'kitchen', 'to': 'kitchen', 'by': 'you', 'at': at(minutesAgo - 2)},
          ],
    )
    ..['total'] = 128553
    ..['itemsSubtotal'] = 127530
    ..['deliveryLine'] = 'House 12, second floor, behind the old bus stand, Station Road, Bemetara 491335'
    ..['lines'] = [
      {
        'name': longDish,
        'qty': 24,
        'price': 4180,
        'addons': ['Extra butter', 'Mint raita', 'Roasted papad'],
      },
      {'name': 'Garlic Naan', 'qty': 2, 'price': 40},
      {'name': 'Cold Coffee', 'qty': 1, 'price': 90},
    ];
}

Map<String, dynamic> bigMenu() => {
  'restaurantId': 's1',
  'categories': ['Starters', 'North Indian main course and gravies', 'Desserts'],
  'items': [
    itemJson('p1', 'Paneer Tikka', sold: 42, stock: 3, lowAt: 5)..['popular'] = true,
    itemJson('p2', longDish, price: 1280, sold: 12480, stock: 0, lowAt: 5)
      ..['availableDays'] = [1, 2, 3]
      ..['availableFrom'] = '11:00'
      ..['availableTo'] = '15:30'
      ..['pendingPrice'] = 1450,
    itemJson(
        'p3',
        'Chicken Biryani',
        price: 260,
        category: 'North Indian main course and gravies',
        veg: false,
        sold: 80,
        stock: 120,
        lowAt: 10,
        variants: [
          {'id': 'v1', 'name': 'Half', 'price': 160, 'available': true},
          {'id': 'v2', 'name': 'Full, serves four people', 'price': 2600, 'available': false},
        ],
      )
      ..['description'] = 'Slow-cooked basmati rice with chicken, saffron and fried onions.'
      ..['addonGroups'] = [
        {
          'id': 'g1',
          'name': 'Choose your accompaniments',
          'minSelect': 0,
          'maxSelect': 3,
          'addons': [
            {'id': 'a1', 'name': 'Mint raita', 'price': 30, 'available': true},
            {'id': 'a2', 'name': 'Boiled egg with masala', 'price': 120, 'available': false},
          ],
        },
      ],
    itemJson(
      'p4',
      'Dal Makhani',
      price: 210,
      category: 'North Indian main course and gravies',
      available: false,
      sold: 12,
    )..['approvalStatus'] = 'pending',
    itemJson('p5', 'Gulab Jamun', price: 80, category: 'Desserts', sold: 5)
      ..['hidden'] = true
      ..['hiddenReason'] = 'The photo shows a different dish.',
  ],
  'inventorySupported': true,
  'canEdit': true,
};

Map<String, dynamic> bigPayments() => paymentsJson(due: 2865075)
  ..['totalEarnings'] = 104248600
  ..['amountSettled'] = 101383525
  ..['outstandingCorrections'] = 1240
  ..['breakdown'] = {
    'orderValue': 142324780,
    'collectedOnline': 40324780,
    'collectedCash': 102000000,
    'foodSales': 128324780,
    'vendorDiscounts': 2324780,
    'commission': 19324780,
    'commissionGst': 3478460,
    'otherCharges': 120000,
    'refunds': 1240,
    'netEarnings': 104248600,
    'pendingSettlement': 2865075,
  };

Map<String, dynamic> bigReport() {
  final r = reportJson();
  r['totals'] = {
    ...r['totals'] as Map,
    'grossSales': 128324780,
    'netSales': 126000000,
    'earnings': 104248600,
    'charges': 22923240,
    'orders': 49506,
    'completed': 48210,
    'cancelled': 1296,
    'settled': 101383525,
    'unsettled': 2865075,
    'codOrders': 40210,
    'onlineOrders': 9296,
  };
  return r;
}

Map<String, dynamic> statementJson() => {
  'id': 's1',
  'shopName': longShop,
  'periodLabel': '29 Sep–5 Oct 2026',
  'status': 'paid',
  'paidAt': '2026-10-14T06:00:00Z',
  'paymentRef': 'UTR20261014HDFC0001234567890',
  'paidTo': 'HDFC Bank ••••4321',
  'commissionPct': 18,
  'commissionGstPct': 18,
  'otherChargesPerOrder': 5,
  'foodGross': 12821400,
  'commission': 2307852,
  'commissionGst': 415413,
  'otherCharges': 205,
  'refundsRecovered': 120,
  'netPayable': 10097810,
  'lines': [
    for (var i = 0; i < 4; i++)
      {
        'orderId': 'o$i',
        'code': '#A1B2C$i',
        'deliveredAt': '2026-10-0${i + 1}T08:00:00Z',
        'paymentMethod': i.isEven ? 'online' : 'cod',
        'sale': i == 1 ? 128500 : 500,
        'platformDiscount': i == 1 ? 50 : 0,
        'commission': 90,
        'commissionGst': 16,
        'otherCharges': 5,
        'refundRecovered': i == 2 ? 120 : 0,
        'earnings': i == 1 ? 105394 : 394,
        'contribution': i == 2 ? -64 : 394,
      },
  ],
};

Map<String, dynamic> bigOffers() {
  final o = offersJson();
  (o['own'] as List).add({
    'code': 'ANNAPURNAFESTIVE100',
    'label': 'Navratri special thali offer for families',
    'kind': 'percent',
    'value': 15,
    'minOrder': 1999,
    'maxDiscount': 1500,
    'active': false,
    'redemptions': 12480,
    'maxRedemptions': 50000,
    'status': 'paused',
    'startsAt': '2026-11-01T00:00:00Z',
    'endsAt': '2026-12-31T00:00:00Z',
    'impact': {'orders': 12480, 'sales': 128324780, 'discount': 2324780},
  });
  return o;
}

Map<String, dynamic> bigReviews() {
  final r = reviewsJson();
  (r['reviews'] as List).insert(0, {
    'id': 'cc33',
    'orderCode': '#Z9Y8X7',
    'rating': 3,
    'comment': 'Food was tasty but it took a long time to come, and one of the four naans was missing from the bag. Please check before sending.',
    'createdAt': '2026-10-21T08:00:00Z',
    'details': [],
    'reply': null,
  });
  (r['insights'] as Map)['topCustomers'] = [
    {'name': 'Chandrashekhar Venkataraman I.', 'orders': 147, 'spent': 1282400, 'lastOrderAt': '2026-10-20T08:00:00Z'},
    {'name': 'Asha V.', 'orders': 7, 'spent': 2400, 'lastOrderAt': '2026-10-20T08:00:00Z'},
  ];
  return r;
}

Map<String, dynamic> bigInbox() {
  final i = inboxJson(unread: 128);
  (i['items'] as List).insert(1, {
    'id': 'cc',
    'category': 'products',
    'title': 'Special Paneer Butter Masala Combo is out of stock',
    'body': 'It was switched off for customers. Add stock to sell it again.',
    'data': <String, dynamic>{},
    'read': false,
    'createdAt': DateTime.now().subtract(const Duration(hours: 30)).toUtc().toIso8601String(),
  });
  return i;
}

Map<String, dynamic> threadJson() {
  String at(int h) => DateTime.now().subtract(Duration(hours: h)).toUtc().toIso8601String();
  return {
    'ticket': {
      'id': 't1',
      'number': 1204,
      'category': 'payments',
      'subject': 'Payout for the last week of September is missing from my account',
      'status': 'waiting_on_requester',
      'createdAt': at(40),
      'updatedAt': at(2),
    },
    'messages': [
      {
        'id': 'm1',
        'body': 'I have not received the payment for 29 Sep to 5 Oct. Please check with the bank.',
        'fromYou': true,
        'attachments': [],
        'createdAt': at(40),
      },
      {
        'id': 'm2',
        'body': 'We are checking with the bank. Can you send the last four digits of the account?',
        'fromYou': false,
        'attachments': [],
        'createdAt': at(2),
      },
    ],
  };
}
