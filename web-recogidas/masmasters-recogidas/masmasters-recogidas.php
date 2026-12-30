<?php
/**
 * Plugin Name: Masmasters · Recogidas con aviso a ELDOMTECS SAT
 * Description: Formulario de recogida con pago por adelantado en la página de Stripe (tarjeta y Bizum). Al confirmarse el pago, los datos pasan solos a la app ELDOMTECS SAT. Uso: [masmasters_recogida]
 * Version: 1.2.3
 * Requires at least: 6.4
 * Requires PHP: 7.4
 * Requires Plugins: woocommerce
 * Author: ELDOMTECS, S.L.
 */
defined( 'ABSPATH' ) || exit;

final class MM_Recogidas {
	const OPC       = 'mm_recogidas';
	const DATOS     = '_mm_recogida';
	const FOTO      = '_mm_recogida_foto';
	const ENVIADO   = '_mm_sat_enviado';
	const ANULADO   = '_mm_sat_anulado';
	const COBRO     = '_mm_cobro'; // entrada del SAT que se cobra
	const ESPERAS   = array( 60, 300, 900, 3600, 21600, 43200, 86400 ); // reintentos: 1 min … 24 h
	const MODELOS   = array( 'TM21', 'TM31', 'TM5', 'TM6' );
	const PROVINCIAS = array( '46' => 'V', '12' => 'CS', '03' => 'A' );

	const SESION    = '_mm_stripe_sesion';
	const PRUEBA    = '_mm_prueba'; // pagado con la clave de prueba de Stripe
	const DESISTE   = '_mm_desistimiento'; // fecha en que el cliente desistió
	const MEDIO     = '_mm_medio'; // forma de pago real según Stripe: card, bizum…
	const API       = 'https://api.stripe.com/v1/';
	const API_V     = '2026-05-27.dahlia'; // primera versión con Bizum

	private static $errores = array();

	public static function iniciar() {
		register_activation_hook( __FILE__, array( __CLASS__, 'activar' ) );
		add_action( 'before_woocommerce_init', function () {
			if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
				\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
			}
		} );
		add_shortcode( 'masmasters_recogida', array( __CLASS__, 'formulario' ) );
		add_action( 'template_redirect', array( __CLASS__, 'recibir' ), 1 );
		add_action( 'template_redirect', array( __CLASS__, 'enlace' ), 1 );
		add_action( 'template_redirect', array( __CLASS__, 'vuelta' ), 1 );
		add_action( 'template_redirect', array( __CLASS__, 'desistir' ), 1 );
		add_action( 'woocommerce_email_after_order_table', array( __CLASS__, 'enlace_correo' ), 20, 4 );
		add_action( 'rest_api_init', array( __CLASS__, 'rutas' ) );
		add_filter( 'woocommerce_payment_complete_order_status', function ( $estado, $id = 0, $p = null ) {
			$p = $p instanceof WC_Order ? $p : wc_get_order( $id );
			return $p && 'recogida' === self::tipo( $p ) ? 'processing' : $estado; // pagado, pero el servicio no ha terminado
		}, 10, 3 );
		add_action( 'woocommerce_payment_complete', array( __CLASS__, 'pagado' ) );
		add_action( 'woocommerce_order_status_processing', array( __CLASS__, 'pagado' ) );
		add_action( 'woocommerce_order_status_completed', array( __CLASS__, 'pagado' ) );
		add_action( 'woocommerce_order_status_cancelled', array( __CLASS__, 'anulado' ) );
		add_action( 'woocommerce_order_status_refunded', array( __CLASS__, 'anulado' ) );
		add_action( 'mm_sat_enviar', array( __CLASS__, 'enviar' ), 10, 3 );
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'add_meta_boxes', array( __CLASS__, 'caja_pedido' ) );
		add_filter( 'woocommerce_order_actions', array( __CLASS__, 'accion_pedido' ), 10, 2 );
		add_action( 'woocommerce_order_action_mm_sat_reenviar', array( __CLASS__, 'reenviar' ) );
	}

	/* ---------- ajustes ---------- */
	private static function opc() {
		return wp_parse_args( get_option( self::OPC, array() ), array( 'url' => '', 'publica' => '', 'clave' => '', 'rev' => 20, 'ida' => 10, 'condiciones' => '', 'iban' => '', 'stripe' => '', 'gancho' => '', 'firma' => '' ) );
	}

	public static function activar() {
		$o   = self::opc();
		$ini = __DIR__ . '/valores-iniciales.php';
		if ( is_readable( $ini ) ) {
			foreach ( (array) include $ini as $k => $v ) {
				if ( empty( $o[ $k ] ) ) {
					$o[ $k ] = $v;
				}
			}
		}
		if ( ! $o['clave'] ) {
			$o['clave'] = bin2hex( random_bytes( 32 ) );
		}
		update_option( self::OPC, $o, false );
	}

	public static function menu() {
		add_submenu_page( 'woocommerce', 'Recogidas y SAT', 'Recogidas y SAT', 'manage_woocommerce', 'mm-recogidas', array( __CLASS__, 'pagina' ) );
	}

	public static function pagina() {
		$o     = self::opc();
		$aviso = '';
		if ( isset( $_POST['mm_guardar'] ) && check_admin_referer( 'mm_recogidas' ) && current_user_can( 'manage_woocommerce' ) ) {
			$o['url']         = untrailingslashit( esc_url_raw( wp_unslash( $_POST['url'] ?? '' ) ) );
			$o['publica']     = sanitize_text_field( wp_unslash( $_POST['publica'] ?? '' ) );
			$o['condiciones'] = esc_url_raw( wp_unslash( $_POST['condiciones'] ?? '' ) );
			$o['rev']         = max( 0, (float) wc_format_decimal( wp_unslash( $_POST['rev'] ?? 20 ) ) );
			$o['ida']         = max( 0, (float) wc_format_decimal( wp_unslash( $_POST['ida'] ?? 10 ) ) );
			$iban             = strtoupper( preg_replace( '/\s+/', '', sanitize_text_field( wp_unslash( $_POST['iban'] ?? '' ) ) ) );
			$fallo            = '' !== $iban && ! self::iban_ok( $iban ) ? 'El IBAN no es correcto: no se ha cambiado.' : '';
			$o['iban']        = $fallo ? $o['iban'] : $iban;
			$nueva            = trim( sanitize_text_field( wp_unslash( $_POST['stripe'] ?? '' ) ) );
			if ( ! empty( $_POST['stripe_quitar'] ) ) {
				$o = self::desconectar( $o );
			} elseif ( '' !== $nueva ) {
				$con = self::conectar( $o, $nueva );
				if ( is_array( $con ) ) {
					$o = $con;
				} else {
					$fallo .= ' Stripe: ' . $con;
				}
			}
			update_option( self::OPC, $o, false );
			do_action( 'litespeed_purge_all' ); // el formulario cambia según haya pago o no
			$aviso = $fallo ? '<div class="notice notice-error"><p>' . esc_html( trim( $fallo ) ) . '</p></div>' : '<div class="notice notice-success"><p>Guardado.</p></div>';
			if ( 'probar' === $_POST['mm_guardar'] ) {
				$r     = self::llamar( array( 'evento' => 'prueba' ) );
				$aviso = true === $r ? '<div class="notice notice-success"><p>✔ Conexión correcta con ELDOMTECS SAT.</p></div>'
					: '<div class="notice notice-error"><p>No hay conexión: ' . esc_html( $r ) . '</p></div>';
			}
		}
		$campo = function ( $k, $t, $tipo = 'text' ) use ( $o ) {
			printf( '<tr><th><label for="%1$s">%2$s</label></th><td><input id="%1$s" name="%1$s" type="%3$s" class="regular-text" value="%4$s"></td></tr>', esc_attr( $k ), esc_html( $t ), esc_attr( $tipo ), esc_attr( $o[ $k ] ) );
		};
		$sql = "select sat_web_clave('" . $o['clave'] . "');";
		echo '<div class="wrap"><h1>Recogidas y ELDOMTECS SAT</h1>' . $aviso; // phpcs:ignore WordPress.Security.EscapeOutput
		echo '<h2>Comprobación</h2><ul>';
		echo '<li>' . ( ! $o['stripe'] ? '✖ Falta la clave de Stripe: el formulario no se enseña.' : ( self::en_pruebas() ? '⚠ Stripe en MODO DE PRUEBA: no se cobra nada y el formulario solo lo ves tú.' : '✔ Stripe en modo real: el formulario cobra a los clientes.' ) ) . '</li>';
		echo '<li>' . ( $o['firma'] ? '✔ Stripe avisa a la web de los pagos y devoluciones.' : '✖ Stripe aún no avisa a la web: guarda la clave para conectarlo.' ) . '</li>';
		echo '</ul><form method="post">';
		wp_nonce_field( 'mm_recogidas' );
		echo '<table class="form-table">';
		$campo( 'url', 'Project URL de Supabase', 'url' );
		$campo( 'publica', 'Clave publishable (pública) de Supabase' );
		$campo( 'rev', 'Revisión (€, IVA incl.)' );
		$campo( 'ida', 'Recogida (€, IVA incl.)' );
		$campo( 'condiciones', 'Enlace a las condiciones del servicio', 'url' );
		$campo( 'iban', 'IBAN para pagar por transferencia antes del envío (opcional)' );
		echo '<tr><th><label for="stripe">Clave secreta de Stripe</label></th><td><input id="stripe" name="stripe" type="password" class="regular-text" autocomplete="new-password" placeholder="' . esc_attr( $o['stripe'] ? 'Guardada. Pega otra para cambiarla' : 'sk_test_… o rk_test_…' ) . '">' . ( $o['stripe'] ? '<br><label><input type="checkbox" name="stripe_quitar" value="1"> Quitar la clave guardada</label>' : '' ) . '<p class="description">Empieza con la de prueba. No la compartas con nadie ni la mandes por chat.</p></td></tr>';
		echo '</table><p><button class="button button-primary" name="mm_guardar" value="si">Guardar</button> <button class="button" name="mm_guardar" value="probar">Guardar y probar la conexión</button></p></form>';
		echo '<h2>Clave de la conexión</h2><p>Copia esta línea, pégala en Supabase → SQL Editor → New query y pulsa Run. No la compartas con nadie.</p><p><input type="text" readonly class="large-text code" onclick="this.select()" value="' . esc_attr( $sql ) . '"></p>';
		echo '<h2>Botón para desistir</h2><p>Sale en el formulario, en la pantalla de pago recibido y en los correos del pedido. Pon también este enlace en el pie de la web, con el texto «Desistir del contrato aquí»: <code>' . esc_html( self::url_desistir() ) . '</code></p>';
		echo '<h2>Formulario</h2><p>Escribe <code>[masmasters_recogida]</code> en la página «Pedir recogida».</p></div>';
	}

	/* ---------- formulario ---------- */
	private static function v( $k ) {
		return isset( $_POST[ $k ] ) && is_string( $_POST[ $k ] ) ? trim( wp_unslash( $_POST[ $k ] ) ) : ''; // phpcs:ignore WordPress.Security
	}

	public static function formulario() {
		if ( ! function_exists( 'WC' ) ) {
			return '';
		}
		if ( ! self::hay_pago() ) {
			return '<p>Ahora mismo no podemos cobrar en la web. Pide la recogida por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a>.</p>';
		}
		$o  = self::opc();
		$t  = function ( $k, $l, $tipo, $auto, $extra = '' ) {
			return sprintf( '<p><label for="mm_%1$s">%2$s</label><input id="mm_%1$s" name="mm_%1$s" type="%3$s" autocomplete="%4$s" value="%5$s" %6$s></p>', $k, esc_html( $l ), $tipo, $auto, esc_attr( self::v( 'mm_' . $k ) ), $extra );
		};
		$total = wc_price( $o['rev'] + $o['ida'] );
		$cond  = $o['condiciones'] ? '<a href="' . esc_url( $o['condiciones'] ) . '" target="_blank" rel="noopener">condiciones del servicio</a>' : 'condiciones del servicio';
		$priv  = get_privacy_policy_url();
		$chk   = function ( $k, $html, $req ) {
			return '<p class="mm-chk"><label><input type="checkbox" name="mm_' . $k . '" value="1"' . checked( self::v( 'mm_' . $k ), '1', false ) . ( $req ? ' required' : '' ) . '> <span>' . $html . '</span></label></p>';
		};
		$h  = '<style>.mm-rec p{margin:0 0 14px}.mm-rec label{display:block;font-weight:600;margin-bottom:4px}.mm-rec input:not([type=checkbox]):not([type=file]),.mm-rec select,.mm-rec textarea{width:100%;font-size:16px;padding:10px;box-sizing:border-box}.mm-rec .mm-chk label{display:flex;gap:10px;font-weight:400;align-items:flex-start}.mm-rec .mm-chk input{margin-top:5px;flex:none}.mm-rec .mm-err{background:#fdecea;color:#b42318;padding:12px 16px;border-radius:6px;margin-bottom:16px}.mm-rec .mm-no{position:absolute;left:-9999px}.mm-rec button .amount,.mm-rec button bdi{color:inherit}.mm-rec button{font-size:17px;padding:14px 22px;width:100%}</style>';
		$h .= ( self::en_pruebas() ? '<p style="background:#fff3cd;padding:12px"><b>Modo de prueba:</b> no se cobra nada y solo lo ves tú.</p>' : '' ) . '<form id="formulario" class="mm-rec" method="post" enctype="multipart/form-data" action="' . esc_url( get_permalink() ) . '#formulario">';
		if ( self::$errores ) {
			$h .= '<div class="mm-err" role="alert"><b>Revisa estos datos:</b><br>' . implode( '<br>', array_map( 'esc_html', self::$errores ) ) . '</div>';
		}
		$h .= $t( 'nombre', 'Nombre y apellidos', 'text', 'name', 'required maxlength="120"' );
		$h .= $t( 'tel', 'Teléfono con WhatsApp', 'tel', 'tel', 'required maxlength="20"' );
		$h .= $t( 'email', 'Correo electrónico', 'email', 'email', 'required maxlength="120"' );
		$h .= $t( 'dom', 'Dirección de recogida (calle, número, piso)', 'text', 'street-address', 'required maxlength="200"' );
		$h .= $t( 'cp', 'Código postal', 'text', 'postal-code', 'required inputmode="numeric" pattern="(46|12|03)[0-9]{3}" maxlength="5" title="Recogemos en Valencia (46), Castellón (12) y Alicante (03)"' );
		$h .= $t( 'pob', 'Población', 'text', 'address-level2', 'required maxlength="80"' );
		$h .= '<p><label for="mm_modelo">Modelo</label><select id="mm_modelo" name="mm_modelo" required><option value="">Elige tu modelo</option>';
		foreach ( self::MODELOS as $m ) {
			$h .= '<option' . selected( self::v( 'mm_modelo' ), $m, false ) . '>' . $m . '</option>';
		}
		$h .= '</select></p><p><label for="mm_averia">Qué le pasa</label><textarea id="mm_averia" name="mm_averia" rows="4" required maxlength="1500" placeholder="Código de error, ruidos, no calienta, no pesa…">' . esc_textarea( self::v( 'mm_averia' ) ) . '</textarea></p>';
		$h .= '<p><label for="mm_foto">Foto de la pantalla con el error (opcional)</label><input id="mm_foto" name="mm_foto" type="file" accept="image/jpeg,image/png"></p>';
		$h .= '<p><label for="mm_uso">Uso de la máquina</label><select id="mm_uso" name="mm_uso"><option value="domestico">Doméstico</option><option value="profesional"' . selected( self::v( 'mm_uso' ), 'profesional', false ) . '>Profesional (hostelería, colectividades, comercio)</option></select></p>';
		$h .= $t( 'horario', 'Días y horas en que hay alguien en casa', 'text', 'off', 'required maxlength="300"' );
		$h .= '<p class="mm-no" aria-hidden="true"><label>No rellenar<input name="mm_web" tabindex="-1" autocomplete="off"></label></p>';
		$h .= $chk( 'cond', 'He leído las ' . $cond . '.', true );
		$h .= $chk( 'inicio', 'Solicito que empecéis el servicio ya. Sé que, cuando la revisión esté terminada, ya no podré desistir de ella.', true );
		$h .= $chk( 'digital', 'Quiero recibir el resguardo, el presupuesto y la factura por WhatsApp o correo.', false );
		$h .= '<p><small>ELDOMTECS, S.L. usa estos datos para gestionar la recogida, la reparación y la factura.' . ( $priv ? ' <a href="' . esc_url( $priv ) . '" target="_blank" rel="noopener">Política de privacidad</a>.' : '' ) . '</small></p>';
		$h .= '<button type="submit" name="mm_recogida" value="1">Pagar ' . wp_kses_post( $total ) . ' y pedir la recogida</button></form><p class="mm-desistir"><small>¿Ya has pedido una recogida y quieres cancelarla? <a href="' . esc_url( self::url_desistir() ) . '" rel="nofollow">Desistir del contrato aquí</a></small></p>';
		return $h;
	}

	public static function recibir() {
		if ( '1' !== self::v( 'mm_recogida' ) || ! function_exists( 'WC' ) || ! self::hay_pago() ) {
			return;
		}
		nocache_headers();
		if ( '' !== self::v( 'mm_web' ) ) { // trampa para robots
			wp_safe_redirect( home_url() );
			exit;
		}
		$d = array();
		foreach ( array( 'nombre' => 120, 'dom' => 200, 'pob' => 80, 'horario' => 300 ) as $k => $max ) {
			$d[ $k ] = mb_substr( sanitize_text_field( self::v( 'mm_' . $k ) ), 0, $max );
		}
		$d['averia']  = mb_substr( sanitize_textarea_field( self::v( 'mm_averia' ) ), 0, 1500 );
		$d['email']   = sanitize_email( self::v( 'mm_email' ) );
		$d['tel']     = preg_replace( '/^(?:\+|00)34/', '', preg_replace( '/[^\d+]/', '', self::v( 'mm_tel' ) ) );
		$d['cp']      = self::v( 'mm_cp' );
		$d['modelo']  = self::v( 'mm_modelo' );
		$d['uso']     = 'profesional' === self::v( 'mm_uso' ) ? 'profesional' : 'domestico';
		$d['digital'] = '1' === self::v( 'mm_digital' );

		$e = array();
		foreach ( array( 'nombre' => 'Falta el nombre.', 'dom' => 'Falta la dirección.', 'pob' => 'Falta la población.', 'averia' => 'Cuéntanos qué le pasa a la máquina.', 'horario' => 'Dinos cuándo hay alguien en casa.' ) as $k => $txt ) {
			if ( '' === $d[ $k ] ) {
				$e[] = $txt;
			}
		}
		if ( ! preg_match( '/^[6-9]\d{8}$/', $d['tel'] ) ) {
			$e[] = 'El teléfono no es correcto.';
		}
		if ( ! is_email( $d['email'] ) ) {
			$e[] = 'El correo no es correcto.';
		}
		if ( ! preg_match( '/^(46|12|03)\d{3}$/', $d['cp'] ) ) {
			$e[] = 'Solo recogemos en las provincias de Valencia, Castellón y Alicante.';
		}
		if ( ! in_array( $d['modelo'], self::MODELOS, true ) ) {
			$e[] = 'Elige el modelo.';
		}
		if ( '1' !== self::v( 'mm_cond' ) || '1' !== self::v( 'mm_inicio' ) ) {
			$e[] = 'Marca las dos casillas obligatorias.';
		}
		$foto = $e ? '' : self::foto( $e );
		if ( $e ) {
			self::$errores = $e;
			return;
		}
		$o         = self::opc();
		$d['cond'] = gmdate( 'Y-m-d\TH:i:s\Z' );
		$d['rev']  = (float) $o['rev'];
		$d['ida']  = (float) $o['ida'];

		$pedido = wc_create_order( array( 'created_via' => 'mm_recogida', 'customer_id' => get_current_user_id() ) );
		if ( is_wp_error( $pedido ) ) {
			self::$errores = array( 'No hemos podido crear el pedido. Escríbenos por WhatsApp al 963 369 549.' );
			return;
		}
		$n   = preg_split( '/\s+/', $d['nombre'], 2 );
		$dir = array( 'first_name' => $n[0], 'last_name' => $n[1] ?? '', 'address_1' => $d['dom'], 'city' => $d['pob'], 'postcode' => $d['cp'], 'state' => self::PROVINCIAS[ substr( $d['cp'], 0, 2 ) ], 'country' => 'ES', 'email' => $d['email'], 'phone' => $d['tel'] );
		foreach ( array( 'Revisión de Thermomix ' . $d['modelo'] => $d['rev'], 'Recogida a domicilio' => $d['ida'] ) as $txt => $importe ) {
			if ( $importe <= 0 ) {
				continue;
			}
			self::linea( $pedido, $txt, $importe, $dir );
		}
		$pedido->set_address( $dir, 'billing' );
		$pedido->update_taxes();
		$pedido->calculate_totals( false );
		$pedido->update_meta_data( self::DATOS, $d );
		if ( $foto ) {
			$pedido->update_meta_data( self::FOTO, $foto );
		}
		$pedido->set_customer_note( $d['modelo'] . ': ' . $d['averia'] );
		$pedido->save();
		self::ir_a_pagar( $pedido );
	}

	/* Reduce la foto y la devuelve como JPEG sin metadatos (tampoco la ubicación). */
	private static function foto( &$e ) {
		$f = $_FILES['mm_foto'] ?? null; // phpcs:ignore WordPress.Security
		if ( ! $f || UPLOAD_ERR_NO_FILE === $f['error'] ) {
			return '';
		}
		$tipo = UPLOAD_ERR_OK === $f['error'] && is_uploaded_file( $f['tmp_name'] ) ? wp_get_image_mime( $f['tmp_name'] ) : false;
		$px   = $tipo ? getimagesize( $f['tmp_name'] ) : false;
		if ( ! in_array( $tipo, array( 'image/jpeg', 'image/png' ), true ) || $f['size'] > 15 * MB_IN_BYTES || ! $px || $px[0] * $px[1] > 60000000 ) {
			$e[] = 'No hemos podido leer la foto. Prueba con otra en JPG o PNG, o envíanosla por WhatsApp.';
			return '';
		}
		$ed = wp_get_image_editor( $f['tmp_name'] );
		if ( ! is_wp_error( $ed ) ) {
			$ed->maybe_exif_rotate();
			$ed->resize( 1280, 1280 );
			$ed->set_quality( 78 );
			$r = $ed->save( get_temp_dir() . 'mm-foto-' . wp_generate_password( 20, false ) . '.jpg', 'image/jpeg' );
			if ( ! is_wp_error( $r ) ) {
				$bin = file_get_contents( $r['path'] ); // phpcs:ignore WordPress.WP.AlternativeFunctions
				wp_delete_file( $r['path'] );
				if ( $bin && strlen( $bin ) < 2000000 ) {
					return 'data:image/jpeg;base64,' . base64_encode( $bin ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions
				}
			}
		}
		$e[] = 'No hemos podido leer la foto. Envíanosla por WhatsApp.';
		return '';
	}

	/* ---------- Stripe: página de pago alojada (tarjeta y Bizum) ---------- */
	private static function en_pruebas() {
		return (bool) preg_match( '/^[sr]k_test_/', self::opc()['stripe'] );
	}

	/* Con la clave de prueba, solo puede usarlo quien administra la tienda. */
	private static function hay_pago() {
		$o = self::opc();
		return $o['stripe'] && $o['firma'] && ( ! self::en_pruebas() || current_user_can( 'manage_woocommerce' ) );
	}

	/* Devuelve la respuesta (array) o el motivo del fallo (texto). */
	private static function stripe( $metodo, $ruta, $datos = array(), $clave = '', $unica = '' ) {
		$cab = array( 'Authorization' => 'Bearer ' . ( $clave ? $clave : self::opc()['stripe'] ), 'Stripe-Version' => self::API_V );
		if ( $unica ) {
			$cab['Idempotency-Key'] = $unica;
		}
		$r = wp_remote_request( self::API . $ruta, array( 'method' => $metodo, 'timeout' => 20, 'headers' => $cab, 'body' => $datos ) );
		if ( is_wp_error( $r ) ) {
			return $r->get_error_message();
		}
		$j = json_decode( wp_remote_retrieve_body( $r ), true );
		$c = wp_remote_retrieve_response_code( $r );
		return 200 === $c && is_array( $j ) ? $j : sanitize_text_field( $j['error']['message'] ?? 'sin respuesta' ) . ' [' . $c . ']';
	}

	private static function conectar( $o, $clave ) {
		if ( ! preg_match( '/^[sr]k_(test|live)_[A-Za-z0-9]{10,}$/', $clave ) ) {
			return 'esa no es una clave secreta. Tiene que empezar por sk_ o rk_.';
		}
		$g = self::stripe( 'POST', 'webhook_endpoints', array(
			'url'            => rest_url( 'mm-recogidas/v1/stripe' ),
			'api_version'    => self::API_V,
			'description'    => 'Recogidas Masmasters',
			'enabled_events' => array( 'checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed', 'checkout.session.expired', 'charge.refunded', 'charge.dispute.created' ),
		), $clave );
		if ( ! is_array( $g ) || empty( $g['secret'] ) ) {
			return 'no se ha podido conectar (' . ( is_array( $g ) ? 'sin firma' : $g ) . '). No se ha cambiado la clave.';
		}
		$o           = self::desconectar( $o );
		$o['stripe'] = $clave;
		$o['gancho'] = $g['id'];
		$o['firma']  = $g['secret'];
		return $o;
	}

	private static function desconectar( $o ) {
		if ( $o['stripe'] && $o['gancho'] ) {
			self::stripe( 'DELETE', 'webhook_endpoints/' . rawurlencode( $o['gancho'] ), array(), $o['stripe'] );
		}
		$o['stripe'] = '';
		$o['gancho'] = '';
		$o['firma']  = '';
		return $o;
	}

	/* Un solo proceso a la vez por pedido: el aviso de Stripe y la vuelta del cliente llegan casi juntos. */
	private static function cerrojo( $id, $abrir = false ) {
		global $wpdb;
		$n = 'mm_pago_' . md5( $wpdb->prefix . $id );
		return '1' === (string) $wpdb->get_var( $abrir ? $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $n ) : $wpdb->prepare( 'SELECT GET_LOCK(%s, 10)', $n ) ); // phpcs:ignore WordPress.DB
	}

	/* Pedido leído de la base de datos, no de la memoria: otro proceso puede haberlo cambiado. */
	private static function releer( $id ) {
		clean_post_cache( $id );
		if ( function_exists( 'wc_get_container' ) && class_exists( '\Automattic\WooCommerce\Caches\OrderCache' ) ) {
			wc_get_container()->get( \Automattic\WooCommerce\Caches\OrderCache::class )->remove( $id );
		}
		$p = wc_get_order( $id );
		if ( $p ) {
			$p->read_meta_data( true );
		}
		return $p;
	}

	private static function centimos( $p ) {
		return (int) round( (float) $p->get_total() * 100 );
	}

	private static function url_vuelta( $p, $r ) {
		return add_query_arg( array( 'mm_pago' => $r, 'p' => $p->get_id(), 'k' => $p->get_order_key() ), home_url( '/' ) );
	}

	private static function sin_pago( $motivo, $p ) {
		$p->add_order_note( 'Stripe: no se pudo abrir el pago (' . $motivo . ').' );
		self::cerrojo( $p->get_id(), true );
		self::pantalla( 'No hemos podido abrir el pago', '<p>No se te ha cobrado nada. Vuelve a intentarlo en unos minutos o escríbenos por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a>.</p>', 503 );
	}

	private static function ir_a_pagar( $p ) {
		$id = $p->get_id();
		if ( ! self::cerrojo( $id ) ) {
			self::pantalla( 'Un momento', '<p>Estamos abriendo el pago. Vuelve a intentarlo en unos segundos.</p>', 503 );
		}
		$p = self::releer( $id );
		if ( $p->is_paid() || ! $p->has_status( array( 'pending', 'failed' ) ) ) {
			self::cerrojo( $id, true );
			wp_safe_redirect( self::url_vuelta( $p, 'ok' ) );
			exit;
		}
		$ant = $p->get_meta( self::SESION );
		$s   = $ant ? self::stripe( 'GET', 'checkout/sessions/' . rawurlencode( $ant ) ) : null;
		if ( is_string( $s ) && ! str_contains( $s, '[404]' ) ) { // sin saber si ya pagó, no se abre otro cobro
			self::sin_pago( $s, $p );
		}
		if ( is_array( $s ) && 'complete' === $s['status'] ) {
			self::cerrojo( $id, true );
			wp_safe_redirect( self::url_vuelta( $p, 'ok' ) );
			exit;
		}
		if ( ! is_array( $s ) || 'open' !== $s['status'] || (int) $s['amount_total'] !== self::centimos( $p ) ) {
			if ( is_array( $s ) && 'open' === $s['status'] ) {
				self::stripe( 'POST', 'checkout/sessions/' . rawurlencode( $ant ) . '/expire' );
			}
			$que   = implode( ' + ', array_map( function ( $l ) {
				return $l->get_name();
			}, array_values( $p->get_items( 'fee' ) ) ) );
			$datos = array(
				'mode'                => 'payment',
				'locale'              => 'es',
				'client_reference_id' => (string) $id,
				'metadata'            => array( 'mm_pedido' => (string) $id, 'mm_web' => home_url() ),
				'payment_intent_data' => array( 'description' => 'Masmasters · pedido ' . $id, 'metadata' => array( 'mm_pedido' => (string) $id ) ),
				'line_items'          => array( array( 'quantity' => 1, 'price_data' => array( 'currency' => 'eur', 'unit_amount' => self::centimos( $p ), 'product_data' => array( 'name' => mb_substr( $que, 0, 250 ) ) ) ) ),
				'success_url'         => self::url_vuelta( $p, 'ok' ),
				'cancel_url'          => self::url_vuelta( $p, 'no' ),
			);
			if ( $p->get_billing_email() ) {
				$datos['customer_email'] = $p->get_billing_email();
			}
			$s = self::stripe( 'POST', 'checkout/sessions', $datos, '', 'mm-' . md5( home_url() . '|' . $p->get_order_key() . '|' . $ant . '|' . self::centimos( $p ) ) );
			if ( ! is_array( $s ) || ! str_starts_with( $s['url'] ?? '', 'https://' ) ) {
				self::sin_pago( is_array( $s ) ? 'sin enlace' : $s, $p );
			}
			$p->update_meta_data( self::SESION, $s['id'] );
			if ( self::en_pruebas() ) {
				$p->update_meta_data( self::PRUEBA, '1' );
			} else {
				$p->delete_meta_data( self::PRUEBA );
			}
			$p->save();
		}
		self::cerrojo( $id, true );
		wp_redirect( $s['url'], 303 ); // phpcs:ignore WordPress.Security.SafeRedirect -- dirección que da Stripe
		exit;
	}

	/* Da el pedido por pagado si Stripe dice que lo está y todo cuadra. Devuelve true, o el motivo. */
	private static function confirmar( $id, $s ) {
		if ( ! self::cerrojo( $id ) ) {
			return 'ocupado';
		}
		$p  = self::releer( $id );
		$pi = (string) ( $s['payment_intent'] ?? '' );
		$r  = 'pendiente';
		if ( 'paid' === ( $s['payment_status'] ?? '' ) ) {
			if ( (int) $s['amount_total'] !== self::centimos( $p ) || 'eur' !== $s['currency'] ) {
				$r = 'importe';
				self::avisar( $p, 'Stripe ha cobrado un importe distinto al del pedido. Revísalo en Stripe: ' . $pi );
			} elseif ( $p->get_transaction_id() === $pi ) {
				$r = true;
			} elseif ( $p->is_paid() || $p->has_status( 'refunded' ) ) {
				$r = true;
				self::avisar( $p, 'Hay un segundo cobro de este pedido en Stripe. Devuélvelo desde Stripe: ' . $pi );
			} else {
				$p->set_payment_method( 'stripe' );
				$c = $pi ? self::stripe( 'GET', 'payment_intents/' . rawurlencode( $pi ) . '?expand[]=latest_charge' ) : '';
				$m = is_array( $c ) ? sanitize_key( $c['latest_charge']['payment_method_details']['type'] ?? '' ) : '';
				$p->update_meta_data( self::MEDIO, $m );
				$p->set_payment_method_title( array( 'bizum' => 'Bizum (Stripe)', 'card' => 'Tarjeta (Stripe)' )[ $m ] ?? 'Tarjeta o Bizum (Stripe)' );
				$r = $p->payment_complete( $pi ) ? true : 'pedido';
			}
		}
		self::cerrojo( $id, true );
		return $r;
	}

	/* Nota en el pedido y correo, una sola vez por texto. */
	private static function avisar( $p, $txt ) {
		$h = '_mm_aviso_' . md5( $txt );
		if ( $p->get_meta( $h ) ) {
			return;
		}
		$p->update_meta_data( $h, '1' );
		$p->save();
		$p->add_order_note( $txt );
		wp_mail( get_option( 'admin_email' ), 'Revisar el pago del pedido ' . $p->get_id(), $txt . "\n\nPedido: " . $p->get_edit_order_url() );
	}

	/* El cliente vuelve de la página de pago. */
	public static function vuelta() {
		if ( empty( $_GET['mm_pago'] ) || ! function_exists( 'WC' ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		nocache_headers();
		defined( 'DONOTCACHEPAGE' ) || define( 'DONOTCACHEPAGE', true );
		$p = wc_get_order( absint( $_GET['p'] ?? 0 ) ); // phpcs:ignore WordPress.Security.NonceVerification
		$k = isset( $_GET['k'] ) && is_string( $_GET['k'] ) ? wp_unslash( $_GET['k'] ) : ''; // phpcs:ignore WordPress.Security
		if ( ! $p instanceof WC_Order || ! self::tipo( $p ) || ! hash_equals( $p->get_order_key(), $k ) ) {
			self::pantalla( 'Enlace no válido', '<p>Escríbenos por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a>.</p>', 404 );
		}
		if ( ! $p->is_paid() && $p->has_status( array( 'pending', 'failed' ) ) ) {
			$s = $p->get_meta( self::SESION ) ? self::stripe( 'GET', 'checkout/sessions/' . rawurlencode( $p->get_meta( self::SESION ) ) ) : 'sin sesión';
			$r = is_array( $s ) ? self::confirmar( $p->get_id(), $s ) : $s;
			if ( true !== $r ) {
				if ( 'ok' === $_GET['mm_pago'] || ( is_array( $s ) && 'complete' === $s['status'] ) ) { // phpcs:ignore WordPress.Security
					self::pantalla( 'Estamos confirmando tu pago', '<p>Puede tardar un par de minutos. No pagues otra vez: te avisaremos en cuanto lo tengamos.</p><p><a href="">Volver a comprobar</a></p>' );
				}
				if ( isset( $_POST['mm_ok'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
					self::ir_a_pagar( $p );
				}
				self::pantalla( 'Pago sin terminar', '<p>No se te ha cobrado nada. Puedes volver a intentarlo cuando quieras.</p><form method="post"><button name="mm_ok" value="1">Volver al pago</button></form>' );
			}
			$p = self::releer( $p->get_id() );
		}
		if ( $p->has_status( 'cancelled' ) ) {
			self::pantalla( 'Solicitud caducada', '<p>No se te ha cobrado nada. Vuelve a rellenar el formulario o escríbenos por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a>.</p>', 410 );
		}
		if ( $p->has_status( 'refunded' ) ) {
			self::pantalla( 'Pago devuelto', '<p>Este pago se ha devuelto. Si tienes dudas, escríbenos por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a>.</p>' );
		}
		if ( $p->has_status( 'on-hold' ) ) {
			self::pantalla( 'Esperando tu transferencia', self::datos_iban( $p ) );
		}
		self::pantalla( '¡Gracias! Pago recibido', ( 'recogida' === self::tipo( $p )
			? '<p><b>Hemos recibido tu solicitud de recogida.</b> Te escribiremos por WhatsApp con la fecha y el número de seguimiento. Mientras tanto, embala la máquina con el vaso, las cuchillas y la tapa, limpios y secos, y sin los demás accesorios.</p>'
			: '<p>Te avisaremos cuando salga el envío.</p>' ) . '<p>Tu número de pedido es el <b>' . (int) $p->get_id() . '</b>.</p><p><small>Si cambias de idea: <a href="' . esc_url( self::url_desistir( $p ) ) . '">desistir del contrato aquí</a>.</small></p>' );
	}

	private static function datos_iban( $p ) {
		$iban = self::opc()['iban'];
		return '<p>Importe: <b>' . wp_kses_post( wc_price( $p->get_total() ) ) . '</b><br>' . ( $iban ? 'IBAN: <b>' . esc_html( trim( chunk_split( $iban, 4, ' ' ) ) ) . '</b><br>Titular: ELDOMTECS, S.L.<br>' : '' ) . 'Concepto: <b>Pedido ' . (int) $p->get_id() . '</b></p><p>Enviaremos el aparato en cuanto llegue.</p>';
	}

	private static function por_transferencia( $p, $que ) {
		$ant = $p->get_meta( self::SESION );
		if ( $ant ) { // que no quede abierto un pago con tarjeta del mismo importe
			$x = self::stripe( 'POST', 'checkout/sessions/' . rawurlencode( $ant ) . '/expire' );
			$s = is_array( $x ) ? $x : self::stripe( 'GET', 'checkout/sessions/' . rawurlencode( $ant ) );
			if ( is_string( $s ) ? ! str_contains( $s, '[404]' ) : 'expired' !== $s['status'] ) {
				wp_safe_redirect( self::url_vuelta( $p, 'ok' ) );
				exit;
			}
		}
		$p->set_payment_method( 'bacs' );
		$p->set_payment_method_title( 'Transferencia bancaria' );
		$p->update_status( 'on-hold', 'El cliente pagará por transferencia. Cuando llegue el dinero, pon el pedido en «Completado».' );
		self::pantalla( 'Esperando tu transferencia', "<p>$que</p>" . self::datos_iban( $p ) );
	}

	public static function rutas() {
		register_rest_route( 'mm-recogidas/v1', '/stripe', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'gancho' ), 'permission_callback' => '__return_true' ) ); // se comprueba la firma
	}

	public static function gancho( $req ) {
		$cuerpo = $req->get_body();
		$firma  = self::opc()['firma'];
		$t      = 0;
		$bien   = false;
		$partes = array_map( 'trim', explode( ',', (string) $req->get_header( 'stripe_signature' ) ) );
		foreach ( $partes as $x ) {
			$t = str_starts_with( $x, 't=' ) ? (int) substr( $x, 2 ) : $t;
		}
		foreach ( $partes as $x ) {
			$bien = $bien || ( $firma && str_starts_with( $x, 'v1=' ) && hash_equals( hash_hmac( 'sha256', $t . '.' . $cuerpo, $firma ), substr( $x, 3 ) ) );
		}
		if ( ! $bien || abs( time() - $t ) > 300 ) {
			return new WP_REST_Response( array( 'ok' => false ), 400 );
		}
		$ev = json_decode( $cuerpo, true );
		$s  = $ev['data']['object'] ?? array();
		$ok = new WP_REST_Response( array( 'ok' => true ), 200 );
		if ( str_starts_with( $ev['type'] ?? '', 'checkout.session.' ) ) {
			$p = ( $s['metadata']['mm_web'] ?? '' ) === home_url() ? wc_get_order( absint( $s['metadata']['mm_pedido'] ?? 0 ) ) : false;
			if ( ! $p instanceof WC_Order || ! self::tipo( $p ) ) {
				return $ok; // cobro de Stripe ajeno a este plugin
			}
			if ( 'checkout.session.expired' === $ev['type'] ) {
				if ( 'recogida' === self::tipo( $p ) && $p->has_status( array( 'pending', 'failed' ) ) && $p->get_meta( self::SESION ) === $s['id'] ) {
					$p->update_status( 'cancelled', 'El cliente no terminó el pago.' );
				}
				return $ok;
			}
			if ( 'checkout.session.async_payment_failed' === $ev['type'] ) {
				$p->add_order_note( 'Stripe: el pago no se completó.' );
				return $ok;
			}
			return 'ocupado' === self::confirmar( $p->get_id(), $s ) ? new WP_REST_Response( array( 'ok' => false ), 503 ) : $ok;
		}
		$pi = $s['payment_intent'] ?? '';
		$l  = $pi && is_string( $pi ) ? wc_get_orders( array( 'limit' => 1, 'transaction_id' => $pi ) ) : array();
		$p  = $l ? $l[0] : false;
		if ( ! $p || ! self::tipo( $p ) ) {
			return $ok;
		}
		if ( 'charge.dispute.created' === $ev['type'] ) {
			self::avisar( $p, 'El cliente ha reclamado este pago a su banco. Responde en Stripe antes de la fecha límite: ' . $pi );
		} elseif ( 'charge.refunded' === $ev['type'] && ! empty( $s['refunded'] ) && ! $p->has_status( 'refunded' ) ) {
			$p->update_status( 'refunded', 'Devuelto por completo desde Stripe.' );
		} elseif ( 'charge.refunded' === $ev['type'] && empty( $s['refunded'] ) ) {
			$p->add_order_note( 'Stripe: devueltos ' . number_format( (int) $s['amount_refunded'] / 100, 2, ',', '.' ) . ' € de este pago.' );
		}
		return $ok;
	}

	/* ---------- desistimiento: función en línea con confirmación y acuse de recibo ---------- */
	private static function url_desistir( $p = null ) {
		return add_query_arg( array( 'mm_desistir' => 1 ) + ( $p ? array( 'p' => $p->get_id(), 'k' => $p->get_order_key() ) : array() ), home_url( '/' ) );
	}

	public static function enlace_correo( $p, $admin = false, $texto = false, $correo = null ) {
		if ( $admin || ! $p instanceof WC_Order || ! self::tipo( $p ) || ! $p->is_paid() ) {
			return;
		}
		$u = self::url_desistir( $p );
		echo $texto ? "\nDesistir del contrato aquí: " . esc_url_raw( $u ) . "\n" : '<p>Si cambias de idea: <a href="' . esc_url( $u ) . '">desistir del contrato aquí</a>.</p>'; // phpcs:ignore WordPress.Security.EscapeOutput
	}

	public static function desistir() {
		if ( empty( $_GET['mm_desistir'] ) || ! function_exists( 'WC' ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		nocache_headers();
		defined( 'DONOTCACHEPAGE' ) || define( 'DONOTCACHEPAGE', true );
		$wa    = '<a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a>';
		$k     = isset( $_GET['k'] ) && is_string( $_GET['k'] ) ? wp_unslash( $_GET['k'] ) : ''; // phpcs:ignore WordPress.Security
		$p     = $k ? wc_get_order( absint( $_GET['p'] ?? 0 ) ) : false; // phpcs:ignore WordPress.Security.NonceVerification
		$p     = $p instanceof WC_Order && self::tipo( $p ) && hash_equals( $p->get_order_key(), $k ) ? $p : false;
		$num   = $p ? (string) $p->get_id() : preg_replace( '/\D/', '', self::v( 'mm_num' ) );
		$email = $p && $p->get_billing_email() && '' === self::v( 'mm_email' ) ? $p->get_billing_email() : sanitize_email( self::v( 'mm_email' ) );
		$nom   = $p && '' === self::v( 'mm_nombre' ) ? $p->get_formatted_billing_full_name() : mb_substr( sanitize_text_field( self::v( 'mm_nombre' ) ), 0, 120 );
		$paso  = self::v( 'mm_paso' );
		$error = '';
		if ( '' !== $paso ) {
			$tope = 'mm_desistir_' . md5( (string) ( $_SERVER['REMOTE_ADDR'] ?? '' ) ); // phpcs:ignore WordPress.Security
			if ( ! $p && (int) get_transient( $tope ) >= 15 ) {
				self::pantalla( 'Demasiados intentos', "<p>Escríbenos por $wa o a eldomtecs@gmail.com y lo tramitamos.</p>", 429 );
			}
			if ( ! $p ) {
				$x = $num ? wc_get_order( absint( $num ) ) : false;
				if ( $x instanceof WC_Order && self::tipo( $x ) && $email && 0 === strcasecmp( $x->get_billing_email(), $email ) ) {
					$p = $x;
				} else {
					set_transient( $tope, (int) get_transient( $tope ) + 1, HOUR_IN_SECONDS );
					$error = 'No encontramos ese pedido con ese correo. Revisa los datos.';
				}
			}
			if ( ! $error && ( mb_strlen( $nom ) < 3 || ! is_email( $email ) ) ) {
				$error = 'Escribe tu nombre y tu correo, para mandarte el justificante.';
			}
		}
		if ( $p && $p->get_meta( self::DESISTE ) ) {
			self::pantalla( 'Desistimiento ya recibido', '<p>Lo recibimos el <b>' . esc_html( wp_date( 'd/m/Y \\a \\l\\a\\s H:i', (int) $p->get_meta( self::DESISTE ) ) ) . "</b>. Si tienes dudas, escríbenos por $wa.</p>" );
		}
		if ( $p && $p->has_status( array( 'refunded', 'cancelled' ) ) ) {
			self::pantalla( 'Este pedido ya está cancelado', "<p>No tienes que hacer nada más. Si tienes dudas, escríbenos por $wa.</p>" );
		}
		if ( $p && ! $p->is_paid() && ! $p->has_status( 'on-hold' ) ) {
			self::pantalla( 'Este pedido no está pagado', "<p>No se te ha cobrado nada, así que no hay contrato que cancelar. Si crees que es un error, escríbenos por $wa.</p>" );
		}
		if ( 'confirmar' === $paso && ! $error ) {
			self::anotar_desistimiento( $p, $nom, $email );
		}
		$oculto = function ( $n, $v ) {
			return '<input type="hidden" name="' . $n . '" value="' . esc_attr( $v ) . '">';
		};
		if ( 'revisar' === $paso && ! $error ) {
			self::pantalla( 'Confirma que quieres desistir', '<p>Pedido <b>' . (int) $p->get_id() . '</b>, de ' . esc_html( $nom ) . '.<br>Mandaremos el justificante a <b>' . esc_html( $email ) . '</b>.</p><p>Te devolveremos lo que corresponda según nuestra política de devoluciones.</p><form method="post">' . $oculto( 'mm_num', $num ) . $oculto( 'mm_nombre', $nom ) . $oculto( 'mm_email', $email ) . '<button name="mm_paso" value="confirmar">Confirmar desistimiento</button></form><p><a href="' . esc_url( home_url( '/' ) ) . '">No, seguir con la reparación</a></p>' );
		}
		$campo = function ( $n, $l, $v, $extra ) {
			return "<p><label>$l<br><input name=\"$n\" value=\"" . esc_attr( $v ) . "\" required $extra></label></p>";
		};
		self::pantalla( 'Desistir del contrato', '<p>Tienes 14 días naturales desde que contrataste. No hace falta que expliques por qué.</p>' . ( $error ? '<p role="alert" style="color:#b42318"><b>' . esc_html( $error ) . '</b></p>' : '' ) . '<form method="post">'
			. $campo( 'mm_num', 'Número de pedido', $num, 'inputmode="numeric"' . ( $p ? ' readonly' : '' ) ) . $campo( 'mm_nombre', 'Nombre y apellidos', $nom, 'autocomplete="name" maxlength="120"' ) . $campo( 'mm_email', $p ? 'Correo para el justificante' : 'Correo que usaste al pedirlo', $email, 'type="email" autocomplete="email" maxlength="120"' )
			. "<button name=\"mm_paso\" value=\"revisar\">Desistir del contrato aquí</button></form><p>¿No tienes el número de pedido? Escríbenos por $wa.</p>" );
	}

	private static function anotar_desistimiento( $p, $nom, $email ) {
		$id = $p->get_id();
		if ( ! self::cerrojo( $id ) ) {
			self::pantalla( 'Un momento', '<p>Vuelve a intentarlo en unos segundos.</p>', 503 );
		}
		$p = self::releer( $id );
		if ( $p->get_meta( self::DESISTE ) ) { // doble pulsación
			self::cerrojo( $id, true );
			wp_safe_redirect( self::url_desistir( $p ) );
			exit;
		}
		$t = time();
		$p->update_meta_data( self::DESISTE, (string) $t );
		$p->save();
		self::cerrojo( $id, true );
		$cuando = wp_date( 'd/m/Y \\a \\l\\a\\s H:i:s', $t );
		$desde  = $p->get_date_paid() ? $p->get_date_paid() : $p->get_date_created();
		$limite = new DateTime( wp_date( 'Y-m-d', $desde->getTimestamp() ) . ' 23:59:59', wp_timezone() );
		$limite->modify( '+14 days' ); // días naturales, sin contar el del contrato
		$tarde  = $t > $limite->getTimestamp();
		$p->add_order_note( "El cliente ha desistido del contrato el $cuando ($nom, $email)." . ( $tarde ? ' OJO: han pasado más de 14 días.' : '' ) );
		$ok = wp_mail( $email, 'Justificante de desistimiento · pedido ' . $id, "Hemos recibido tu desistimiento.\n\nPedido: $id\nNombre: $nom\nRecibido: $cuando (hora de la web)\nDeclaración: «Desisto del contrato de servicio con número de pedido {$id}».\n\nTe devolveremos lo que corresponda en un máximo de 14 días naturales, por el mismo medio con el que pagaste.\n\nELDOMTECS, S.L. (Masmasters) · C/ Almazora 42, 46010 Valencia · WhatsApp 963 369 549 · eldomtecs@gmail.com" );
		wp_mail( get_option( 'admin_email' ), 'DESISTIMIENTO del pedido ' . $id, "$nom ($email) ha desistido del pedido $id el $cuando.\n" . ( $tarde ? "OJO: han pasado más de 14 días desde el contrato.\n" : '' ) . "\nQué hacer:\n1. Para la recogida, la revisión o la reparación.\n2. Devuelve en Stripe lo que corresponda antes de 14 días naturales" . ( $p->get_transaction_id() ? ' (pago ' . $p->get_transaction_id() . ')' : '' ) . ".\n   - Sin recoger todavía: todo.\n   - Recogido y sin revisar: la revisión.\n   - Trabajo empezado: la parte que no se haya hecho.\n   - Trabajo terminado: nada.\n\nPedido: " . $p->get_edit_order_url() );
		if ( ! $ok ) {
			$p->add_order_note( 'No se pudo enviar el justificante de desistimiento por correo: mándaselo tú.' );
		}
		self::pantalla( 'Desistimiento recibido', '<p>Pedido <b>' . (int) $id . '</b>. Recibido el <b>' . esc_html( $cuando ) . '</b>.</p><p>' . ( $ok ? 'Te hemos mandado el justificante a <b>' . esc_html( $email ) . '</b>.' : '<b>No hemos podido mandarte el correo.</b> Haz una captura de esta pantalla: te enviaremos el justificante.' ) . '</p><p>Te devolveremos lo que corresponda en un máximo de 14 días naturales, por el mismo medio con el que pagaste.</p>' );
	}

	/* ---------- enlaces firmados por la app: pago previo al envío y confirmación de entrega ---------- */
	public static function enlace() {
		if ( empty( $_GET['mm_sat'] ) || ! is_string( $_GET['mm_sat'] ) || ! function_exists( 'WC' ) ) {
			return;
		}
		nocache_headers();
		defined( 'DONOTCACHEPAGE' ) || define( 'DONOTCACHEPAGE', true ); // LiteSpeed y otras cachés
		$o = self::opc();
		$p = wp_unslash( $_GET['mm_sat'] ); // phpcs:ignore WordPress.Security
		$f = isset( $_GET['f'] ) && is_string( $_GET['f'] ) ? wp_unslash( $_GET['f'] ) : ''; // phpcs:ignore WordPress.Security
		$d = $o['clave'] && hash_equals( hash_hmac( 'sha256', 'enlace.' . $p, $o['clave'] ), $f ) ? json_decode( base64_decode( strtr( $p, '-_', '+/' ) ), true ) : null; // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions
		if ( ! $d || $d['x'] < time() ) {
			self::pantalla( 'Enlace no válido', '<p>Este enlace ha caducado o no es correcto. Escríbenos por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a> y te mandamos otro.</p>', 410 );
		}
		$que   = esc_html( $d['a'] . ' · entrada ' . $d['n'] );
		$pulsa = isset( $_POST['mm_ok'] ); // solo cuenta si se pulsa: WhatsApp abre los enlaces para la vista previa
		if ( 'recibido' === $d['t'] ) {
			if ( ! $pulsa ) {
				self::pantalla( '¿Te ha llegado?', "<p>$que</p><form method=\"post\"><button name=\"mm_ok\" value=\"1\">Sí, lo he recibido</button></form><p>Si ha llegado con algún golpe, no pulses: mándanos fotos por <a href=\"https://wa.me/34963369549\">WhatsApp</a>.</p>" );
			}
			$r = self::llamar( array( 'evento' => 'recibido', 'item' => $d['i'] ) );
			self::pantalla( true === $r ? '¡Gracias!' : 'No hemos podido guardarlo', true === $r ? '<p>Hemos anotado que has recibido tu aparato. Guarda la factura: es tu garantía.</p>' : '<p>Vuelve a intentarlo en unos minutos.</p>', true === $r ? 200 : 503 );
		}
		if ( 'renuncia' === $d['t'] || 'venta' === $d['t'] ) {
			self::salida( $d, $que, $pulsa );
		}
		$clave   = $d['i'] . '|' . (int) $d['c'];
		$importe = $d['c'] / 100;
		$pedido  = null;
		if ( $pulsa && ! self::cerrojo( 'cobro' . $clave ) ) { // dos pulsaciones seguidas no abren dos cobros
			self::pantalla( 'Un momento', '<p>Estamos abriendo el pago. Vuelve a intentarlo en unos segundos.</p>', 503 );
		}
		foreach ( wc_get_orders( array( 'limit' => 5, 'status' => array( 'pending', 'failed', 'on-hold', 'processing', 'completed' ), 'meta_key' => '_mm_cobro_clave', 'meta_value' => $clave ) ) as $x ) { // phpcs:ignore WordPress.DB.SlowDBQuery
			if ( ! $pedido || $x->is_paid() ) {
				$pedido = $x;
			}
		}
		if ( $pedido && $pedido->is_paid() ) {
			self::pantalla( 'Ya está pagado', "<p>$que</p><p>Hemos recibido tu pago. Te avisaremos cuando salga el envío.</p>" );
		}
		if ( $pedido && $pedido->has_status( 'on-hold' ) ) {
			self::pantalla( 'Esperando tu transferencia', "<p>$que</p>" . self::datos_iban( $pedido ) );
		}
		$tarjeta = self::hay_pago();
		$transf  = '' !== $o['iban'];
		if ( ! $tarjeta && ! $transf ) {
			self::pantalla( 'Ahora mismo no podemos cobrar en la web', '<p>Escríbenos por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a> y te decimos cómo pagar.</p>', 503 );
		}
		if ( ! $pulsa ) {
			self::pantalla( 'Pago antes del envío', "<p>$que</p><p style=\"font-size:1.6em\"><b>" . wp_kses_post( wc_price( $importe ) ) . '</b></p><form method="post">' . ( $tarjeta ? '<p><button name="mm_ok" value="1">Pagar con tarjeta o Bizum</button></p>' : '' ) . ( $transf ? '<p><button name="mm_ok" value="transferencia" style="background:#fff;color:#0b6e4f;border:2px solid #0b6e4f">Pagar por transferencia</button></p>' : '' ) . '</form>' );
		}
		$por_transf = $transf && ( ! $tarjeta || 'transferencia' === $_POST['mm_ok'] ); // phpcs:ignore WordPress.Security
		if ( ! $pedido ) {
			$pedido = wc_create_order( array( 'created_via' => 'mm_cobro', 'customer_id' => get_current_user_id() ) );
			if ( is_wp_error( $pedido ) ) {
				self::pantalla( 'No hemos podido abrir el pago', '<p>Vuelve a intentarlo en unos minutos.</p>', 503 );
			}
			$origen = preg_match( '/^web-(\d+)$/', $d['i'], $m ) ? wc_get_order( (int) $m[1] ) : false;
			$dir    = $origen && $origen->get_meta( self::DATOS ) ? $origen->get_address( 'billing' ) : array( 'country' => 'ES', 'state' => 'V' );
			$pedido->set_address( $dir, 'billing' );
			self::linea( $pedido, 'Reparación y envío · entrada ' . $d['n'], $importe, $dir );
			$pedido->update_meta_data( self::COBRO, $d['i'] );
			$pedido->update_meta_data( '_mm_cobro_clave', $clave );
			$pedido->update_taxes();
			$pedido->calculate_totals( false );
			$pedido->save();
		}
		self::cerrojo( 'cobro' . $clave, true );
		if ( $por_transf ) {
			self::por_transferencia( $pedido, $que );
		}
		self::ir_a_pagar( $pedido );
	}

	/* El cliente no quiere el aparato de vuelta, o lo vende al taller para piezas: acepta por escrito con nombre y documento. */
	private static function salida( $d, $que, $pulsa ) {
		$venta  = 'venta' === $d['t'];
		$precio = wp_strip_all_tags( html_entity_decode( wc_price( $d['c'] / 100 ) ) );
		$titulo = $venta ? 'Vender el aparato para piezas' : 'No quiero el aparato de vuelta';
		$texto  = $venta
			? "Declaro que el aparato es mío, que no procede de ninguna actividad ilícita y que está libre de cargas. Lo vendo a ELDOMTECS, S.L. (Masmasters) por $precio, que se me pagarán por transferencia, y le transmito la propiedad."
			: 'Declaro que el aparato es mío. No quiero que me lo devolváis y lo cedo gratis a ELDOMTECS, S.L. (Masmasters), que puede repararlo y venderlo, aprovechar sus piezas o reciclarlo. Sé que después no podré reclamarlo.';
		$v = array();
		foreach ( array( 'nombre', 'doc', 'iban' ) as $k ) {
			$v[ $k ] = isset( $_POST[ 'mm_' . $k ] ) && is_string( $_POST[ 'mm_' . $k ] ) ? sanitize_text_field( wp_unslash( $_POST[ 'mm_' . $k ] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification
		}
		$v['iban'] = strtoupper( preg_replace( '/\s+/', '', $v['iban'] ) );
		$v['doc']  = strtoupper( preg_replace( '/[\s.-]+/', '', $v['doc'] ) );
		$error     = '';
		if ( $pulsa ) {
			if ( mb_strlen( $v['nombre'] ) < 5 || strlen( $v['doc'] ) < 6 ) {
				$error = 'Escribe tu nombre completo y tu DNI, NIE o pasaporte.';
			} elseif ( $venta && ! self::iban_ok( $v['iban'] ) ) {
				$error = 'Revisa el IBAN: no es correcto.';
			} elseif ( empty( $_POST['mm_si'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
				$error = 'Marca la casilla para aceptar.';
			} else {
				$r = self::llamar( array( 'evento' => 'salida', 'item' => $d['i'], 'tipo' => $d['t'], 'importe' => $d['c'] / 100, 'nombre' => $v['nombre'], 'doc' => $v['doc'], 'iban' => $venta ? $v['iban'] : '' ) );
				if ( true === $r ) {
					self::pantalla( 'Hecho, gracias', "<p>$que</p><p>" . ( $venta ? 'Te haremos la transferencia y te mandaremos el documento de compra.' : 'El aparato se queda con nosotros. Gracias por confiar en Masmasters.' ) . '</p>' );
				}
				if ( str_contains( $r, '[422]' ) ) {
					self::pantalla( 'Enlace no válido', '<p>La propuesta ha cambiado desde que te mandamos este enlace. Escríbenos por <a href="https://wa.me/34963369549">WhatsApp al 963 369 549</a>.</p>', 410 );
				}
				$error = 'No hemos podido guardarlo. Vuelve a intentarlo en unos minutos.';
			}
		}
		$campo = function ( $k, $lab, $extra = '' ) use ( $v ) {
			return "<p><label>$lab<br><input name=\"mm_$k\" value=\"" . esc_attr( $v[ $k ] ) . "\" required $extra></label></p>";
		};
		self::pantalla( $titulo, "<p>$que</p>" . ( $error ? '<p role="alert" style="color:#b42318"><b>' . esc_html( $error ) . '</b></p>' : '' ) . '<form method="post">'
			. $campo( 'nombre', 'Nombre y apellidos', 'autocomplete="name"' ) . $campo( 'doc', 'DNI, NIE o pasaporte' ) . ( $venta ? $campo( 'iban', 'IBAN donde quieres cobrar' ) : '' )
			. '<p><label><input type="checkbox" name="mm_si" value="1" required> ' . esc_html( $texto ) . '</label></p><button name="mm_ok" value="1">Acepto</button></form>' );
	}

	private static function iban_ok( $i ) {
		if ( ! preg_match( '/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/', $i ) || ( str_starts_with( $i, 'ES' ) && 24 !== strlen( $i ) ) ) {
			return false;
		}
		$r = 0;
		foreach ( str_split( substr( $i, 4 ) . substr( $i, 0, 4 ) ) as $c ) {
			foreach ( str_split( base_convert( $c, 36, 10 ) ) as $n ) {
				$r = ( $r * 10 + (int) $n ) % 97;
			}
		}
		return 1 === $r;
	}

	private static function pantalla( $titulo, $html, $codigo = 200 ) {
		status_header( $codigo );
		header( 'X-Robots-Tag: noindex' );
		echo '<!DOCTYPE html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>' . esc_html( $titulo ) . ' · Masmasters</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:520px;margin:8vh auto;padding:0 20px;color:#16181a}button{font:inherit;font-weight:600;background:#0b6e4f;color:#fff;border:0;border-radius:9px;padding:14px 22px;width:100%}input:not([type=checkbox]){font:inherit;width:100%;box-sizing:border-box;padding:10px;border:1px solid #888;border-radius:8px}</style><p><b>MASMASTERS</b> · Servicio técnico</p><h1>' . esc_html( $titulo ) . '</h1>' . $html . '</html>'; // phpcs:ignore WordPress.Security.EscapeOutput
		exit;
	}

	/* Añade un concepto con el IVA de la tienda; el total siempre es el importe indicado. */
	private static function linea( $pedido, $txt, $importe, $dir ) {
		$imp = wc_tax_enabled() ? WC_Tax::calc_tax( $importe, WC_Tax::find_rates( array( 'country' => 'ES', 'state' => $dir['state'] ?? '', 'postcode' => $dir['postcode'] ?? '', 'city' => $dir['city'] ?? '' ) ), true ) : array();
		$l   = new WC_Order_Item_Fee();
		$l->set_name( $txt );
		$l->set_tax_status( $imp ? 'taxable' : 'none' );
		$l->set_amount( $importe - array_sum( $imp ) );
		$l->set_total( $importe - array_sum( $imp ) );
		$l->set_taxes( array( 'total' => $imp ) );
		$pedido->add_item( $l );
	}

	private static function tipo( $p ) {
		return $p->get_meta( self::DATOS ) ? 'recogida' : ( $p->get_meta( self::COBRO ) ? 'cobro' : '' );
	}

	/* ---------- envío a la app ---------- */
	public static function pagado( $id ) {
		$p = wc_get_order( $id );
		if ( $p && ! $p->get_meta( self::ENVIADO ) && $p->is_paid() && self::tipo( $p ) ) {
			self::enviar( $p->get_id(), 'recogida' === self::tipo( $p ) ? 'pagada' : 'cobro', 0 );
		}
	}

	public static function anulado( $id ) {
		$p = wc_get_order( $id );
		if ( $p && self::tipo( $p ) && ! $p->get_meta( self::ANULADO ) && ( $p->get_meta( self::ENVIADO ) || $p->get_date_paid() ) ) {
			self::enviar( $p->get_id(), 'recogida' === self::tipo( $p ) ? 'anulada' : 'cobroAnulado', 0 );
		}
	}

	public static function enviar( $id, $evento, $intento = 0 ) {
		$p    = wc_get_order( $id );
		$anul = in_array( $evento, array( 'anulada', 'cobroAnulado' ), true );
		$meta = $anul ? self::ANULADO : self::ENVIADO;
		if ( ! $p || $p->get_meta( $meta ) ) {
			return;
		}
		$d = $p->get_meta( self::DATOS );
		if ( ! $anul && ! $p->is_paid() ) { // se anuló antes de poder enviarlo
			return;
		}
		if ( 'recogida' !== self::tipo( $p ) && $p->get_meta( self::PRUEBA ) ) { // un pago de prueba nunca cobra una entrada real
			$o = preg_match( '/^web-(\d+)$/', (string) $p->get_meta( self::COBRO ), $m ) ? wc_get_order( (int) $m[1] ) : false;
			if ( ! $o || ! $o->get_meta( self::PRUEBA ) ) {
				$p->add_order_note( 'Pago de prueba: no se anota en ELDOMTECS SAT porque la entrada es real.' );
				return;
			}
		}
		$medio = 'bacs' === $p->get_payment_method() ? 'transferencia' : ( 'bizum' === $p->get_meta( self::MEDIO ) ? 'bizum' : 'tarjeta' );
		if ( 'pagada' === $evento ) {
			$f      = $p->get_date_paid() ? $p->get_date_paid() : new WC_DateTime();
			$cuerpo = array( 'evento' => 'pagada', 'pedido' => (string) $p->get_id(), 'fPago' => $f->date( 'Y-m-d' ), 'medio' => $medio )
				+ array_diff_key( $d, array( 'pob' => 1 ) );
			$cuerpo['cp'] = $d['cp'] . ' ' . $d['pob'];
			if ( $p->get_meta( self::PRUEBA ) ) {
				$cuerpo['nombre'] = 'PRUEBA · ' . $d['nombre'];
			}
			$foto         = $p->get_meta( self::FOTO );
			if ( $foto ) {
				$cuerpo['foto'] = $foto;
			}
		} else {
			$cuerpo = array( 'evento' => $evento, 'pedido' => (string) $p->get_id() );
			if ( 'recogida' !== self::tipo( $p ) ) {
				$cuerpo += array( 'item' => $p->get_meta( self::COBRO ), 'importe' => (float) $p->get_total(), 'medio' => $medio );
			}
		}
		$r = self::llamar( $cuerpo );
		if ( true === $r ) {
			$p->update_meta_data( $meta, gmdate( 'c' ) );
			if ( 'pagada' === $evento ) {
				$p->delete_meta_data( self::FOTO ); // ya está en la app: no se guarda dos veces
			}
			$p->save();
			$p->add_order_note( $anul ? 'ELDOMTECS SAT: anulación avisada.' : ( 'pagada' === $evento ? 'ELDOMTECS SAT: recogida creada en la app.' : 'ELDOMTECS SAT: pago anotado en la app.' ) );
			return;
		}
		$intento = (int) $intento;
		if ( isset( self::ESPERAS[ $intento ] ) ) {
			as_schedule_single_action( time() + self::ESPERAS[ $intento ], 'mm_sat_enviar', array( $id, $evento, $intento + 1 ), 'mm-recogidas' );
		}
		if ( 0 === $intento || ! isset( self::ESPERAS[ $intento ] ) ) {
			$fin = ! isset( self::ESPERAS[ $intento ] );
			$p->add_order_note( 'ELDOMTECS SAT: no se pudo avisar (' . $r . '). ' . ( $fin ? 'No se reintentará más: usa «Reenviar a ELDOMTECS SAT».' : 'Se reintentará solo.' ) );
			if ( $fin ) {
				wp_mail( get_option( 'admin_email' ), 'Recogida sin pasar a ELDOMTECS SAT: pedido ' . $id, "El pedido $id no ha llegado a la app tras varios intentos.\nMotivo: $r\n\nÁbrelo en WooCommerce y usa la acción «Reenviar a ELDOMTECS SAT»." );
			}
		}
	}

	/* Devuelve true o el motivo del fallo. */
	private static function llamar( $datos ) {
		$o = self::opc();
		if ( ! $o['url'] || ! $o['publica'] || ! $o['clave'] ) {
			return 'faltan los datos de Supabase en WooCommerce → Recogidas y SAT';
		}
		$cuerpo = wp_json_encode( $datos );
		$ts     = time();
		$r      = wp_remote_post( $o['url'] . '/rest/v1/rpc/sat_web_recogida', array(
			'timeout' => 12,
			'headers' => array( 'Content-Type' => 'application/json', 'apikey' => $o['publica'] ),
			'body'    => wp_json_encode( array( 'p_cuerpo' => $cuerpo, 'p_ts' => $ts, 'p_firma' => hash_hmac( 'sha256', $ts . '.' . $cuerpo, $o['clave'] ) ) ),
		) );
		if ( is_wp_error( $r ) ) {
			return $r->get_error_message();
		}
		$j = json_decode( wp_remote_retrieve_body( $r ), true );
		if ( 200 === wp_remote_retrieve_response_code( $r ) && ! empty( $j['ok'] ) ) {
			return true;
		}
		return sanitize_text_field( $j['message'] ?? '' ) . ' [' . wp_remote_retrieve_response_code( $r ) . ']';
	}

	/* ---------- pedido en el escritorio ---------- */
	public static function accion_pedido( $a, $p = null ) {
		if ( $p && self::tipo( $p ) ) {
			$a['mm_sat_reenviar'] = 'Reenviar a ELDOMTECS SAT';
		}
		return $a;
	}

	public static function reenviar( $p ) {
		$anulado = $p->has_status( array( 'cancelled', 'refunded' ) );
		$p->delete_meta_data( $anulado ? self::ANULADO : self::ENVIADO ); // la app no duplica: el pedido es la clave
		$p->save();
		$rec = 'recogida' === self::tipo( $p );
		self::enviar( $p->get_id(), $anulado ? ( $rec ? 'anulada' : 'cobroAnulado' ) : ( $rec ? 'pagada' : 'cobro' ), count( self::ESPERAS ) );
	}

	public static function caja_pedido() {
		$pantalla = function_exists( 'wc_get_page_screen_id' ) ? wc_get_page_screen_id( 'shop-order' ) : 'shop_order';
		add_meta_box( 'mm-recogida', 'Recogida', function ( $x ) {
			$p = $x instanceof WP_Post ? wc_get_order( $x->ID ) : $x;
			$d = $p ? $p->get_meta( self::DATOS ) : null;
			if ( ! $d ) {
				echo '<p>No es un pedido de recogida.</p>';
				return;
			}
			$en = $p->get_meta( self::ENVIADO );
			echo '<p><b>' . ( $en ? '✔ En ELDOMTECS SAT' : '⏳ Aún no está en ELDOMTECS SAT' ) . '</b></p><p>Thermomix ' . esc_html( $d['modelo'] ) . ' · uso ' . esc_html( 'profesional' === $d['uso'] ? 'profesional' : 'doméstico' ) . '<br>' . nl2br( esc_html( $d['averia'] ) ) . '<br>En casa: ' . esc_html( $d['horario'] ) . '</p>';
		}, $pantalla, 'side' );
	}
}
MM_Recogidas::iniciar();
