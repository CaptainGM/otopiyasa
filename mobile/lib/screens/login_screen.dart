import 'dart:io';

import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/forgot_password_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/services/notification_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/app_logo.dart';
import 'package:otopiyasa/widgets/google_logo.dart';
import 'package:url_launcher/url_launcher.dart';

class LoginScreen extends StatefulWidget {
  /// E-posta bağlantısından gelindiğinde (doğrulama, şifre sıfırlama) adres hazır yazılı gelir.
  const LoginScreen({super.key, this.initialEmail = ''});

  final String initialEmail;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _api = ApiService();
  late final _emailController = TextEditingController(text: widget.initialEmail);
  final _passwordController = TextEditingController();
  final _confirmPasswordController = TextEditingController();
  final _nameController = TextEditingController();
  bool _loading = false;
  String? _error;
  String? _info;

  /// Giriş denenirken "e-posta doğrulanmamış" döndü; tekrar gönderme düğmesi açılır.
  bool _needsVerification = false;
  /// Kayıt kipinde ad alanı ve şifre kuralları gösterilir.
  bool _registerMode = false;
  /// Sunucuda Google girişi açık mı. Düğme baştan görünür (yanıt beklenirse ekrana birkaç saniye sonra
  /// "fırlıyordu"); yalnızca sunucu açıkça kapalı derse gizlenir. Son yanıt oturum boyunca hatırlanır.
  bool _googleEnabled = ApiService.lastGoogleLoginEnabled ?? true;
  bool _acceptedTerms = false;

  @override
  void initState() {
    super.initState();
    _api.googleLoginEnabled().then((enabled) {
      if (mounted && enabled != null && enabled != _googleEnabled) setState(() => _googleEnabled = enabled);
    });
  }

  /// Google girişi tarayıcıda yapılır; dönüşte uygulama bağlantıyla açılır (bkz. GoogleLoginReturnScreen).
  Future<void> _continueWithGoogle() async {
    setState(() {
      _error = null;
      _info = null;
    });
    final opened = await launchUrl(_api.googleLoginStartUri(), mode: LaunchMode.externalApplication);
    if (!mounted) return;
    setState(() {
      if (opened) {
        _info = 'Tarayıcıda Google hesabını seç. Giriş bitince uygulama otomatik açılır.';
      } else {
        _error = 'Tarayıcı açılamadı. Tekrar dene.';
      }
    });
  }

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    _confirmPasswordController.dispose();
    _nameController.dispose();
    super.dispose();
  }

  Future<void> _submit({required bool register}) async {
    setState(() {
      _loading = true;
      _error = null;
      _info = null;
      _needsVerification = false;
    });

    if (register && !_acceptedTerms) {
      setState(() {
        _error = 'Kayıt olmak için aydınlatma metnini onaylaman gerekir';
        _loading = false;
      });
      return;
    }

    if (register && _nameController.text.trim().isEmpty) {
      setState(() {
        _error = 'Ad soyad zorunludur';
        _loading = false;
      });
      return;
    }
    if (register && _passwordController.text != _confirmPasswordController.text) {
      setState(() {
        _error = 'Şifreler birbiriyle eşleşmiyor';
        _loading = false;
      });
      return;
    }

    try {
      final verifyMessage = await _api.auth(
        register: register,
        email: _emailController.text.trim(),
        password: _passwordController.text,
        // Ad artık kullanıcıdan alınıyor; sabit "Mobil Kullanıcı" yazıyordu ve
        // ilanlarda/tekliflerde herkes aynı isimle görünüyordu.
        name: register ? _nameController.text.trim() : null,
      );
      if (verifyMessage != null) {
        // Kayıt oldu ama oturum açılmadı: önce e-posta doğrulanmalı.
        if (mounted) {
          setState(() {
            _info = verifyMessage;
            _needsVerification = true;
            _registerMode = false;
          });
        }
        return;
      }
      // Girişten sonra bildirim yoklaması başlasın.
      NotificationService.instance.startPolling();
      if (mounted) {
        Navigator.of(context).pop();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(register ? 'Kayıt başarılı' : 'Giriş başarılı')),
        );
      }
    } on NeedsVerificationException catch (error) {
      setState(() {
        _error = error.message;
        _needsVerification = true;
      });
    } catch (error) {
      setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _resendVerification() async {
    final email = _emailController.text.trim();
    if (email.isEmpty) {
      setState(() => _error = 'Önce e-posta adresini gir');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final message = await _api.resendVerification(email);
      if (mounted) setState(() => _info = message);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openForgotPassword() async {
    final message = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => ForgotPasswordScreen(initialEmail: _emailController.text.trim())),
    );
    if (message != null && mounted) {
      _passwordController.clear();
      setState(() {
        _error = null;
        _info = message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Hesap')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          const AppLogo(),
          const SizedBox(height: 24),
          SegmentedButton<bool>(
            segments: const [
              ButtonSegment(value: false, label: Text('Giriş Yap')),
              ButtonSegment(value: true, label: Text('Kayıt Ol')),
            ],
            selected: {_registerMode},
            onSelectionChanged: (s) => setState(() {
              _registerMode = s.first;
              _error = null;
            }),
          ),
          const SizedBox(height: 16),
          // iOS'ta dönüş bağlantısı uygulamayı açmaz (Universal Link kurulumu bekliyor); düğme orada gizli.
          if (_googleEnabled && !Platform.isIOS) ...[
            OutlinedButton.icon(
              onPressed: _loading ? null : _continueWithGoogle,
              icon: const GoogleLogo(),
              label: Text(_registerMode ? 'Google ile kayıt ol' : 'Google ile giriş yap'),
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                const Expanded(child: Divider()),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  child: Text('veya', style: TextStyle(color: Colors.white.withValues(alpha: 0.55), fontSize: 12)),
                ),
                const Expanded(child: Divider()),
              ],
            ),
            const SizedBox(height: 16),
          ],
          if (_registerMode) ...[
            TextField(
              controller: _nameController,
              textCapitalization: TextCapitalization.words,
              decoration: const InputDecoration(labelText: 'Ad Soyad'),
            ),
            const SizedBox(height: 12),
          ],
          TextField(
            controller: _emailController,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(labelText: 'E-posta'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _passwordController,
            obscureText: true,
            decoration: const InputDecoration(labelText: 'Şifre'),
          ),
          if (!_registerMode)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: _loading ? null : _openForgotPassword,
                child: const Text('Şifremi unuttum'),
              ),
            ),
          if (_registerMode) ...[
            const SizedBox(height: 12),
            TextField(
              controller: _confirmPasswordController,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Şifre (tekrar)'),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, style: const TextStyle(color: Colors.redAccent)),
          ],
          if (_info != null) ...[
            const SizedBox(height: 12),
            Text(_info!, style: const TextStyle(color: Colors.greenAccent)),
          ],
          if (_needsVerification) ...[
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _loading ? null : _resendVerification,
              child: const Text('Doğrulama e-postasını tekrar gönder'),
            ),
          ],
          const SizedBox(height: 20),
          if (_registerMode)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                'Şifre en az 8 karakter olmalı; büyük harf, küçük harf, rakam ve '
                'özel karakter içermeli.',
                style: TextStyle(color: Colors.white.withValues(alpha: 0.55), fontSize: 12),
              ),
            ),
          const SizedBox(height: 20),
          if (_registerMode) ...[
            Container(
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.03),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.white.withValues(alpha: 0.1)),
              ),
              child: CheckboxListTile(
                value: _acceptedTerms,
                onChanged: (val) => setState(() => _acceptedTerms = val ?? false),
                activeColor: AppTheme.accent,
                checkColor: const Color(0xFF041018),
                controlAffinity: ListTileControlAffinity.leading,
                contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                title: GestureDetector(
                  onTap: () => launchUrl(
                    Uri.parse('https://otopiyasa.app/gizlilik'),
                    mode: LaunchMode.externalApplication,
                  ),
                  child: Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(
                          text: 'KVKK Aydınlatma Metni ve Gizlilik Politikası',
                          style: TextStyle(
                            color: AppTheme.accent,
                            fontWeight: FontWeight.bold,
                            decoration: TextDecoration.underline,
                            fontSize: 11.5,
                          ),
                        ),
                        TextSpan(
                          text: "'nı okudum, onaylıyorum.",
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.75),
                            fontSize: 11.5,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 12),
          ],
          FilledButton(
            onPressed: (_loading || (_registerMode && !_acceptedTerms)) ? null : () => _submit(register: _registerMode),
            style: FilledButton.styleFrom(
              backgroundColor: AppTheme.accent,
              foregroundColor: const Color(0xFF041018),
              minimumSize: const Size.fromHeight(48),
            ),
            child: Text(_loading
                ? 'Bekleyin...'
                : (_registerMode ? 'Hesap Oluştur' : 'Giriş Yap')),
          ),
          const SizedBox(height: 16),
          Text(
            _registerMode
                ? 'Kayıttan sonra e-postana doğrulama bağlantısı gönderilir; '
                  'giriş yapabilmek için ona tıklaman gerekir.'
                : 'Şifreni unuttuysan "Şifremi unuttum"a dokun; e-postana kod gönderelim.',
            style: TextStyle(color: Colors.white.withValues(alpha: 0.55), fontSize: 12),
          ),
        ],
      ),
    );
  }
}
