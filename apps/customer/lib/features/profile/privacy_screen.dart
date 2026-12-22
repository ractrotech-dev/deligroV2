import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../config/env.dart';
import '../../state/privacy.dart';
import '../../state/providers.dart';

/// Privacy & security: the screen all Deligro apps share.
class PrivacyScreen extends ConsumerWidget {
  const PrivacyScreen({super.key});

  Future<void> _open(BuildContext context, String path) async {
    var opened = false;
    try {
      opened = await launchUrl(Uri.parse('${Env.siteUrl}$path'), mode: LaunchMode.externalApplication);
    } catch (_) {
      // No browser: said below.
    }
    if (!opened && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text("Couldn't open that page.")));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) => Scaffold(
    appBar: AppBar(title: const Text('Privacy & security')),
    body: PrivacyView(
      gate: ref.watch(permissionGateProvider),
      api: ref.watch(privacyApiProvider),
      signedIn: ref.watch(userIdProvider) != null,
      openPage: (path) => _open(context, path),
    ),
  );
}
