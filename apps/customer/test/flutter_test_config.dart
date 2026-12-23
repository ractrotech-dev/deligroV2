import 'dart:async';

import 'package:deligro_motion/deligro_motion.dart';

/// The app's built-in festival days would change how every screen looks on some
/// dates. A test that wants a festival brings its own.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  FestivalStore.calendar = (_) => null;
  await testMain();
}
