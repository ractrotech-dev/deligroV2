// A banner for a shop that is not there is never shown: it would promise an offer
// and open "not found".
import 'package:deligro_customer/data/catalog_repository.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

const _banners = '['
    '{"id":"1","headline":"Gone","target_type":"restaurant","target_value":"gone"},'
    '{"id":"2","headline":"Here","target_type":"restaurant","target_value":"here"},'
    '{"id":"3","headline":"All shops","target_type":"shops","target_value":null}]';

Future<List<String>> _shown({required int shopStatus}) async {
  final db = SupabaseClient(
    'http://localhost:1',
    'test-key',
    authOptions: const AuthClientOptions(autoRefreshToken: false),
    httpClient: MockClient((req) async {
      const headers = {'content-type': 'application/json'};
      if (req.url.path.endsWith('/banners')) return http.Response(_banners, 200, headers: headers, request: req);
      return http.Response(shopStatus == 200 ? '[{"slug":"here"}]' : '{"message":"no"}', shopStatus, headers: headers, request: req);
    }),
  );
  return [for (final b in await CatalogRepository(db).banners('home_hero')) b.headline];
}

void main() {
  test('only banners with a shop to open are shown', () async {
    expect(await _shown(shopStatus: 200), ['Here', 'All shops']);
  });
  test('when the shops cannot be checked, shop banners stay away', () async {
    expect(await _shown(shopStatus: 400), ['All shops']);
  });
}
