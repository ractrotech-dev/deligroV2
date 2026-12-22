import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../config/env.dart';
import '../../state/privacy.dart';
import '../../state/providers.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart' show showSnack;

/// One thing the Rider app holds about the rider.
class _Held {
  const _Held(this.icon, this.title, this.body, this.who, this.howLong);

  final IconData icon;
  final String title;
  final String body;
  final String who;
  final String howLong;
}

/// The records Deligro keeps about a rider. Permissions, documents and where the
/// location goes are explained above them, in the registry's words. Everything
/// here can be checked against the schema and the `/api/rider/*` routes.
const _held = <_Held>[
  _Held(
    Icons.smartphone_rounded,
    'Your phone number',
    'It is how you sign in and how Deligro reaches you.',
    'You and Deligro staff.',
    'For as long as your rider account exists.',
  ),
  _Held(
    Icons.badge_outlined,
    'Your name and photo',
    'The name and profile photo on your account, so Deligro staff know who is riding.',
    'You and Deligro staff.',
    'For as long as your rider account exists.',
  ),
  _Held(
    Icons.local_shipping_outlined,
    'Delivery records',
    'Orders offered to you, and what you did with each: accepted, picked up, delivered or handed back, with times.',
    'You and Deligro staff.',
    'Kept. They are the record behind receipts and payouts, so they are not cleared.',
  ),
  _Held(
    Icons.payments_outlined,
    'Salary and cash records',
    'What you earned, the cash you collected from customers, what you handed over, and expenses you claimed.',
    'You, and the Deligro staff who handle payouts.',
    'Kept as financial records. They are not cleared.',
  ),
];

/// Privacy & data: the screen all Deligro apps share, plus the rider's records.
class PrivacyScreen extends ConsumerWidget {
  const PrivacyScreen({super.key});

  Future<void> _open(BuildContext context, String url) async {
    var opened = false;
    try {
      opened = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    } catch (_) {
      opened = false;
    }
    if (!opened && context.mounted) showSnack(context, "Couldn't open that link.");
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(currentMeProvider);
    final privacyUrl = (me?.privacyUrl ?? '').trim();
    final termsUrl = (me?.termsUrl ?? '').trim();
    Widget link(Key key, IconData icon, String title, String url) => ListTile(
      key: key,
      leading: Icon(icon),
      title: Text(title),
      trailing: const Icon(Icons.open_in_new_rounded, size: 18),
      onTap: () => _open(context, url),
    );

    return Scaffold(
      appBar: AppBar(title: const Text('Privacy & data')),
      body: PrivacyView(
        gate: ref.watch(permissionGateProvider),
        api: ref.watch(privacyApiProvider),
        signedIn: true,
        openPage: (path) => _open(context, '${Env.siteUrl}$path'),
        extra: [
          PrivacySection(title: 'What Deligro keeps about you', children: [for (final h in _held) _HeldRow(held: h)]),
          // The company's own documents, only when Deligro has published them.
          if (privacyUrl.isNotEmpty || termsUrl.isNotEmpty)
            PrivacySection(
              title: 'Policies',
              children: [
                if (privacyUrl.isNotEmpty)
                  link(const Key('row-privacy-policy'), Icons.policy_outlined, 'Privacy policy', privacyUrl),
                if (termsUrl.isNotEmpty) link(const Key('row-terms'), Icons.gavel_rounded, 'Terms', termsUrl),
              ],
            ),
        ],
      ),
    );
  }
}

class _HeldRow extends StatelessWidget {
  const _HeldRow({required this.held});

  final _Held held;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    Widget fact(String label, String text) => Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: '$label ',
              style: TextStyle(color: c.ink, fontWeight: FontWeight.w700),
            ),
            TextSpan(text: text),
          ],
        ),
        style: TextStyle(color: c.muted, fontSize: 13, height: 1.4),
      ),
    );
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: c.surface2,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(held.icon, size: 18, color: c.muted),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  held.title,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  held.body,
                  style: TextStyle(color: c.muted, fontSize: 13, height: 1.4),
                ),
                fact('Who can see it:', held.who),
                fact('How long:', held.howLong),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
