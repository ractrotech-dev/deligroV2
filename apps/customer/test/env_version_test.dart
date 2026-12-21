import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:deligro_customer/config/env.dart';

void main() {
  // The in-app version label and /api/app-version both read Env, so it must
  // match the version the APK is built with.
  test('Env version matches pubspec', () {
    final line = File('pubspec.yaml')
        .readAsLinesSync()
        .firstWhere((l) => l.startsWith('version:'));
    expect(line, 'version: ${Env.versionName}+${Env.versionCode}');
  });
}
