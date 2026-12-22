import 'package:flutter/material.dart';

import 'types.dart';

/// Quieter text in the app's own colour.
Color privacyMuted(BuildContext context) => Theme.of(context).colorScheme.onSurface.withValues(alpha: .72);

/// Everything there is to know about one permission, in the order people ask it.
List<(String, String)> disclosurePoints(PrivacyPermission p) => [
  ('Why', p.why),
  ('What is collected', p.collected),
  ('When', p.when),
  ('Does it leave your phone?', p.sent),
  ('Who receives it', p.recipients.isEmpty ? 'Nobody' : p.recipients.join(', ')),
  ('Where it is kept', p.stored),
  ('For how long', p.kept),
  ('Is it required?', p.isOptional ? 'No, it is optional. ${p.ifDenied}' : 'This feature needs it. ${p.ifDenied}'),
  ('What you can do instead', p.alternative),
  ('How to turn it off', p.revoke),
];

class DisclosurePoints extends StatelessWidget {
  const DisclosurePoints({super.key, required this.item});

  final PrivacyPermission item;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final (term, text) in disclosurePoints(item)) ...[
        Text(term, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
        const SizedBox(height: 2),
        Text(text, style: TextStyle(fontSize: 13.5, height: 1.45, color: privacyMuted(context))),
        const SizedBox(height: 12),
      ],
    ],
  );
}
