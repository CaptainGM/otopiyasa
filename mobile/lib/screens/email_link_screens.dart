import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/forgot_password_screen.dart';
import 'package:otopiyasa/screens/login_screen.dart';
import 'package:otopiyasa/screens/main_shell.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/services/notification_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/deep_link.dart';

/// E-postadaki bağlantılar (doğrulama, şifre sıfırlama) uygulama yüklüyse burada açılır; eskiden yalnızca ilan bağlantıları
/// uygulamaya geliyordu, bunlar tarayıcıda açılıyor ve oturum tarayıcıda kalıyordu.

String _clean(Object error) => error.toString().replaceFirst('Exception: ', '');

/// Uygulama bağlantıyla soğuk açıldıysa altta ana kabuk vardır (bkz. Navigator.defaultGenerateInitialRoutes); yoksa kurulur.
void _leaveToHome(BuildContext context) {
  final navigator = Navigator.of(context);
  if (navigator.canPop()) {
    navigator.popUntil((route) => route.isFirst);
  } else {
    navigator.pushReplacement(MaterialPageRoute(builder: (_) => const MainShell()));
  }
}

void _openLogin(BuildContext context, String email) {
  Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => LoginScreen(initialEmail: email)));
}

/// Sonuç ekranlarının ortak düzeni: simge, başlık, açıklama ve düğmeler ortada.
class _ResultBody extends StatelessWidget {
  const _ResultBody({required this.icon, required this.color, required this.title, this.text, this.children = const []});

  final IconData icon;
  final Color color;
  final String title;
  final String? text;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return ListView(
      padding: const EdgeInsets.fromLTRB(24, 56, 24, 24),
      children: [
        Icon(icon, size: 56, color: color),
        const SizedBox(height: 16),
        Text(title, textAlign: TextAlign.center, style: AppText.display(size: 20)),
        if (text != null) ...[
          const SizedBox(height: 8),
          Text(text!, textAlign: TextAlign.center, style: TextStyle(color: c.muted, height: 1.4)),
        ],
        const SizedBox(height: 24),
        ...children,
      ],
    );
  }
}

ButtonStyle _primaryStyle() => FilledButton.styleFrom(
      backgroundColor: AppTheme.accent,
      foregroundColor: const Color(0xFF041018),
      minimumSize: const Size.fromHeight(48),
    );

enum _VerifyState { working, verified, alreadyVerified, failed }

/// `https://otopiyasa.app/verify-email?email=…&token=…`: hesabı etkinleştirir ve (web'deki gibi) oturum açar.
class VerifyEmailLinkScreen extends StatefulWidget {
  const VerifyEmailLinkScreen({super.key, required this.link});

  final EmailTokenLink link;

  @override
  State<VerifyEmailLinkScreen> createState() => _VerifyEmailLinkScreenState();
}

class _VerifyEmailLinkScreenState extends State<VerifyEmailLinkScreen> {
  final _api = ApiService();
  var _state = _VerifyState.working;
  String _message = '';
  String? _info;
  bool _resending = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _verify());
  }

  Future<void> _verify() async {
    setState(() {
      _state = _VerifyState.working;
      _info = null;
    });
    try {
      // Soğuk açılışta oturum geri yüklemesi bitmeden doğrulanırsa geç biten geri yükleme yeni oturumu ezerdi.
      await _api.sessionReady();
      final result = await _api.verifyEmail(email: widget.link.email, token: widget.link.token);
      if (!result.alreadyVerified) NotificationService.instance.startPolling();
      if (!mounted) return;
      setState(() {
        _state = result.alreadyVerified ? _VerifyState.alreadyVerified : _VerifyState.verified;
        _message = result.message;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _state = _VerifyState.failed;
        _message = _clean(error);
      });
    }
  }

  Future<void> _resend() async {
    setState(() {
      _resending = true;
      _info = null;
    });
    try {
      final message = await _api.resendVerification(widget.link.email);
      if (mounted) setState(() => _info = message);
    } catch (error) {
      if (mounted) setState(() => _info = _clean(error));
    } finally {
      if (mounted) setState(() => _resending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final name = _api.currentUser?['name']?.toString().trim() ?? '';
    final signedInHere = _api.isLoggedIn &&
        _api.currentUser?['email']?.toString().toLowerCase().trim() == widget.link.email.toLowerCase().trim();
    return Scaffold(
      appBar: AppBar(title: const Text('E-posta doğrulama')),
      body: switch (_state) {
        _VerifyState.working => const Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [CircularProgressIndicator(), SizedBox(height: 16), Text('E-posta adresin doğrulanıyor...')],
            ),
          ),
        _VerifyState.verified => _ResultBody(
            icon: Icons.verified_outlined,
            color: c.cheap,
            title: 'E-posta adresin doğrulandı',
            text: name.isEmpty ? 'Hesabın açıldı, uygulamada oturumun açık.' : 'Hoş geldin, $name! Hesabın açıldı, uygulamada oturumun açık.',
            children: [
              FilledButton(onPressed: () => _leaveToHome(context), style: _primaryStyle(), child: const Text('Uygulamaya devam et')),
            ],
          ),
        _VerifyState.alreadyVerified => _ResultBody(
            icon: Icons.mark_email_read_outlined,
            color: c.fair,
            title: 'E-postan zaten doğrulanmış',
            text: signedInHere ? 'Bu hesapla uygulamada oturumun açık.' : 'Bu bağlantı daha önce kullanılmış. Şifrenle giriş yapabilirsin.',
            children: [
              if (signedInHere)
                FilledButton(onPressed: () => _leaveToHome(context), style: _primaryStyle(), child: const Text('Uygulamaya devam et'))
              else ...[
                FilledButton(onPressed: () => _openLogin(context, widget.link.email), style: _primaryStyle(), child: const Text('Giriş yap')),
                TextButton(onPressed: () => _leaveToHome(context), child: const Text('Ana sayfaya dön')),
              ],
            ],
          ),
        _VerifyState.failed => _ResultBody(
            icon: Icons.error_outline,
            color: c.pricey,
            title: 'Doğrulanamadı',
            text: _message,
            children: [
              FilledButton(
                onPressed: _resending ? null : _resend,
                style: _primaryStyle(),
                child: Text(_resending ? 'Gönderiliyor...' : 'Yeni doğrulama bağlantısı gönder'),
              ),
              if (_info != null) ...[
                const SizedBox(height: 12),
                Text(_info!, textAlign: TextAlign.center, style: TextStyle(color: c.muted, height: 1.4)),
              ],
              const SizedBox(height: 8),
              TextButton(onPressed: _verify, child: const Text('Tekrar dene')),
              TextButton(onPressed: () => _leaveToHome(context), child: const Text('Ana sayfaya dön')),
            ],
          ),
      },
    );
  }
}

/// `https://otopiyasa.app/reset-password?email=…&token=…`: web'de istenen sıfırlama bağlantısı uygulamada yeni şifreyle biter.
class ResetPasswordLinkScreen extends StatefulWidget {
  const ResetPasswordLinkScreen({super.key, required this.link});

  final EmailTokenLink link;

  @override
  State<ResetPasswordLinkScreen> createState() => _ResetPasswordLinkScreenState();
}

class _ResetPasswordLinkScreenState extends State<ResetPasswordLinkScreen> {
  final _api = ApiService();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  String? _error;
  String? _done;

  @override
  void dispose() {
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_password.text.isEmpty) {
      setState(() => _error = 'Yeni şifreni gir');
      return;
    }
    if (_password.text != _confirm.text) {
      setState(() => _error = 'Şifreler birbiriyle eşleşmiyor');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _api.sessionReady();
      final message = await _api.resetPasswordWithLink(
        email: widget.link.email,
        token: widget.link.token,
        newPassword: _password.text,
      );
      if (mounted) setState(() => _done = message);
    } catch (error) {
      if (mounted) setState(() => _error = _clean(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resetWithCode() async {
    final message = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => ForgotPasswordScreen(initialEmail: widget.link.email)),
    );
    if (message != null && mounted) {
      setState(() {
        _done = message;
        _error = null;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final done = _done;
    return Scaffold(
      appBar: AppBar(title: const Text('Şifre sıfırlama')),
      body: done != null
          ? _ResultBody(
              icon: Icons.lock_reset,
              color: c.cheap,
              title: 'Şifren güncellendi',
              text: done,
              children: [
                FilledButton(onPressed: () => _openLogin(context, widget.link.email), style: _primaryStyle(), child: const Text('Giriş yap')),
              ],
            )
          : ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Text('${widget.link.email} hesabı için yeni şifreni belirle.', style: const TextStyle(fontSize: 14, height: 1.4)),
                const SizedBox(height: 16),
                TextField(
                  controller: _password,
                  obscureText: true,
                  autofillHints: const [AutofillHints.newPassword],
                  decoration: const InputDecoration(labelText: 'Yeni şifre'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _confirm,
                  obscureText: true,
                  autofillHints: const [AutofillHints.newPassword],
                  decoration: const InputDecoration(labelText: 'Yeni şifre (tekrar)'),
                  onSubmitted: (_) => _busy ? null : _submit(),
                ),
                const SizedBox(height: 6),
                Text(
                  'En az 8 karakter; büyük harf, küçük harf, rakam ve özel karakter içermeli. '
                  'Şifre değişince tüm cihazlardaki oturumlar kapanır.',
                  style: TextStyle(color: c.muted, fontSize: 12, height: 1.35),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 12),
                  Text(_error!, style: TextStyle(color: c.pricey)),
                  // Bağlantının süresi dolduysa uygulama içinden kodla sıfırlanabilir.
                  TextButton(onPressed: _resetWithCode, child: const Text('Kodla sıfırla (yeni kod gönder)')),
                ],
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: _busy ? null : _submit,
                  style: _primaryStyle(),
                  child: Text(_busy ? 'Bekleyin...' : 'Şifreyi güncelle'),
                ),
              ],
            ),
    );
  }
}
