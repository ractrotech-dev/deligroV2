import 'dart:convert';
import 'dart:io';

/// Changes a fixture's text before it is read. The screenshot tests use it to
/// put long names and big amounts into every screen; null everywhere else.
String Function(String json)? fixtureEdit;

/// A contract fixture from `test/fixtures/api/` (written by hand from the
/// Phase 3 plan's pinned JSON; `generated/` holds the server's own output once
/// the integration task emits it).
Map<String, dynamic> apiFixture(String name) {
  final text = File('test/fixtures/api/$name.json').readAsStringSync();
  return jsonDecode(fixtureEdit?.call(text) ?? text) as Map<String, dynamic>;
}
