<?php
/**
 * Plugin Name: Masmasters · Recogidas con aviso a ELDOMTECS SAT
 * Description: Formulario de recogida con pago por adelantado (WooCommerce). Al confirmarse el pago, los datos pasan solos a la app ELDOMTECS SAT. Uso: [masmasters_recogida]
 * Version: 1.2.0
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
	const FUERA     = 'mm_recogidas_fuera'; // peticiones de fuera de la zona (sin datos personales)
	const NOMBRES   = array( '01' => 'Álava', '02' => 'Albacete', '03' => 'Alicante', '04' => 'Almería', '05' => 'Ávila', '06' => 'Badajoz', '07' => 'Baleares', '08' => 'Barcelona', '09' => 'Burgos', '10' => 'Cáceres', '11' => 'Cádiz', '12' => 'Castellón', '13' => 'Ciudad Real', '14' => 'Córdoba', '15' => 'A Coruña', '16' => 'Cuenca', '17' => 'Girona', '18' => 'Granada', '19' => 'Guadalajara', '20' => 'Gipuzkoa', '21' => 'Huelva', '22' => 'Huesca', '23' => 'Jaén', '24' => 'León', '25' => 'Lleida', '26' => 'La Rioja', '27' => 'Lugo', '28' => 'Madrid', '29' => 'Málaga', '30' => 'Murcia', '31' => 'Navarra', '32' => 'Ourense', '33' => 'Asturias', '34' => 'Palencia', '35' => 'Las Palmas', '36' => 'Pontevedra', '37' => 'Salamanca', '38' => 'Santa Cruz de Tenerife', '39' => 'Cantabria', '40' => 'Segovia', '41' => 'Sevilla', '42' => 'Soria', '43' => 'Tarragona', '44' => 'Teruel', '45' => 'Toledo', '46' => 'Valencia', '47' => 'Valladolid', '48' => 'Bizkaia', '49' => 'Zamora', '50' => 'Zaragoza', '51' => 'Ceuta', '52' => 'Melilla' );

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
		add_filter( 'woocommerce_available_payment_gateways', array( __CLASS__, 'solo_pago_previo' ) );
		add_action( 'woocommerce_payment_complete', array( __CLASS__, 'pagado' ) );
		add_action( 'woocommerce_order_status_processing', array( __CLASS__, 'pagado' ) );
		add_action( 'woocommerce_order_status_completed', array( __CLASS__, 'pagado' ) );
		add_action( 'woocommerce_order_status_cancelled', array( __CLASS__, 'anulado' ) );
		add_action( 'woocommerce_order_status_refunded', array( __CLASS__, 'anulado' ) );
		add_action( 'mm_sat_enviar', array( __CLASS__, 'enviar' ), 10, 3 );
		add_action( 'woocommerce_thankyou', array( __CLASS__, 'gracias' ), 5 );
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'add_meta_boxes', array( __CLASS__, 'caja_pedido' ) );
		add_filter( 'woocommerce_order_actions', array( __CLASS__, 'accion_pedido' ), 10, 2 );
		add_action( 'woocommerce_order_action_mm_sat_reenviar', array( __CLASS__, 'reenviar' ) );
	}

	/* ---------- ajustes ---------- */
	private static function opc() {
		return wp_parse_args( get_option( self::OPC, array() ), array( 'url' => '', 'publica' => '', 'clave' => '', 'rev' => 20, 'ida' => 10, 'condiciones' => '' ) );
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
			update_option( self::OPC, $o, false );
			$aviso = '<div class="notice notice-success"><p>Guardado.</p></div>';
			if ( 'probar' === $_POST['mm_guardar'] ) {
				$r     = self::llamar( array( 'evento' => 'prueba' ) );
				$aviso = true === $r ? '<div class="notice notice-success"><p>✔ Conexión correcta con ELDOMTECS SAT.</p></div>'
					: '<div class="notice notice-error"><p>No hay conexión: ' . esc_html( $r ) . '</p></div>';
			}
		}
		$campo = function ( $k, $t, $tipo = 'text' ) use ( $o ) {
			printf( '<tr><th><label for="%1$s">%2$s</label></th><td><input id="%1$s" name="%1$s" type="%3$s" class="regular-text" value="%4$s"></td></tr>', esc_attr( $k ), esc_html( $t ), esc_attr( $tipo ), esc_attr( $o[ $k ] ) );
		};
		$pagos = array();
		foreach ( WC()->payment_gateways()->payment_gateways() as $g ) {
			if ( 'yes' === $g->enabled && ! in_array( $g->id, array( 'cod', 'cheque' ), true ) ) {
				$pagos[] = $g->get_method_title();
			}
		}
		$checkout = wc_get_page_id( 'checkout' ) > 0 && 'publish' === get_post_status( wc_get_page_id( 'checkout' ) );
		$sql      = "select sat_web_clave('" . $o['clave'] . "');";
		echo '<div class="wrap"><h1>Recogidas y ELDOMTECS SAT</h1>' . $aviso; // phpcs:ignore WordPress.Security.EscapeOutput
		echo '<h2>Comprobación</h2><ul>';
		echo '<li>' . ( $pagos ? '✔ Formas de pago: ' . esc_html( implode( ', ', $pagos ) ) : '✖ No hay ninguna forma de pago por adelantado activa: WooCommerce → Ajustes → Pagos.' ) . '</li>';
		echo '<li>' . ( $checkout ? '✔ Página de pago publicada.' : '✖ Falta la página de «Finalizar compra»: WooCommerce → Ajustes → Avanzado.' ) . '</li>';
		if ( defined( 'YWCTM_VERSION' ) || defined( 'YWCTM_FREE_INIT' ) ) {
			echo '<li>⚠ El modo catálogo de YITH está activo. Haz un pedido de prueba: si el pago te lleva a la portada, desactiva en YITH la opción que cierra la página de pago.</li>';
		}
		echo '</ul><form method="post">';
		wp_nonce_field( 'mm_recogidas' );
		echo '<table class="form-table">';
		$campo( 'url', 'Project URL de Supabase', 'url' );
		$campo( 'publica', 'Clave publishable (pública) de Supabase' );
		$campo( 'rev', 'Revisión (€, IVA incl.)' );
		$campo( 'ida', 'Recogida (€, IVA incl.)' );
		$campo( 'condiciones', 'Enlace a las condiciones del servicio', 'url' );
		echo '</table><p><button class="button button-primary" name="mm_guardar" value="si">Guardar</button> <button class="button" name="mm_guardar" value="probar">Guardar y probar la conexión</button></p></form>';
		echo '<h2>Clave de la conexión</h2><p>Copia esta línea, pégala en Supabase → SQL Editor → New query y pulsa Run. No la compartas con nadie.</p><p><input type="text" readonly class="large-text code" onclick="this.select()" value="' . esc_attr( $sql ) . '"></p>';
		echo '<h2>Formulario</h2><p>Escribe <code>[masmasters_recogida]</code> en la página «Pedir recogida».</p>';
		self::informe_fuera();
		echo '</div>';
	}

	/* ---------- formulario ---------- */
	private static function v( $k ) {
		return isset( $_POST[ $k ] ) && is_string( $_POST[ $k ] ) ? trim( wp_unslash( $_POST[ $k ] ) ) : ''; // phpcs:ignore WordPress.Security
	}

	public static function formulario() {
		if ( ! function_exists( 'WC' ) ) {
			return '';
		}
		if ( ! array_diff( array_keys( WC()->payment_gateways()->get_available_payment_gateways() ), array( 'cod', 'cheque' ) ) ) {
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
		$h  = '<style>.mm-rec p{margin:0 0 14px}.mm-rec label{display:block;font-weight:600;margin-bottom:4px}.mm-rec input:not([type=checkbox]):not([type=file]),.mm-rec select,.mm-rec textarea{width:100%;font-size:16px;padding:10px;box-sizing:border-box}.mm-rec .mm-chk label{display:flex;gap:10px;font-weight:400;align-items:flex-start}.mm-rec .mm-chk input{margin-top:5px;flex:none}.mm-rec .mm-err{background:#fdecea;color:#b42318;padding:12px 16px;border-radius:6px;margin-bottom:16px}.mm-rec .mm-no{position:absolute;left:-9999px}.mm-rec button{font-size:17px;padding:14px 22px;width:100%}</style>';
		$h .= '<form id="formulario" class="mm-rec" method="post" enctype="multipart/form-data" action="' . esc_url( get_permalink() ) . '#formulario">';
		if ( self::$errores ) {
			$h .= '<div class="mm-err" role="alert"><b>Revisa estos datos:</b><br>' . implode( '<br>', array_map( 'esc_html', self::$errores ) ) . '</div>';
		}
		$h .= $t( 'nombre', 'Nombre y apellidos', 'text', 'name', 'required maxlength="120"' );
		$h .= $t( 'tel', 'Teléfono con WhatsApp', 'tel', 'tel', 'required maxlength="20"' );
		$h .= $t( 'email', 'Correo electrónico', 'email', 'email', 'required maxlength="120"' );
		$h .= $t( 'dom', 'Dirección de recogida (calle, número, piso)', 'text', 'street-address', 'required maxlength="200"' );
		$h .= $t( 'cp', 'Código postal', 'text', 'postal-code', 'required inputmode="numeric" pattern="[0-9]{5}" maxlength="5" title="Recogemos en la Comunidad Valenciana: Valencia, Castellón y Alicante"' );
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
		$h .= $chk( 'inicio', 'Solicito que empecéis el servicio ya.', true );
		$h .= $chk( 'digital', 'Quiero recibir el resguardo, el presupuesto y la factura por WhatsApp o correo.', false );
		$h .= '<p><small>ELDOMTECS, S.L. usa estos datos para gestionar la recogida, la reparación y la factura.' . ( $priv ? ' <a href="' . esc_url( $priv ) . '" target="_blank" rel="noopener">Política de privacidad</a>.' : '' ) . '</small></p>';
		$h .= '<button type="submit" name="mm_recogida" value="1">Pagar ' . wp_kses_post( $total ) . ' y pedir la recogida</button></form>';
		return $h;
	}

	public static function recibir() {
		if ( '1' !== self::v( 'mm_recogida' ) || ! function_exists( 'WC' ) ) {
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
			if ( preg_match( '/^(\d\d)\d{3}$/', $d['cp'], $m ) && isset( self::NOMBRES[ $m[1] ] ) ) {
				self::apuntar_fuera( $m[1], $d['modelo'] );
				$e[] = 'De momento solo recogemos en la Comunidad Valenciana (Valencia, Castellón y Alicante). Hemos apuntado que nos lo piden desde ' . self::NOMBRES[ $m[1] ] . ' para ampliar el servicio. Si quieres, escríbenos por WhatsApp al 963 369 549.';
			} else {
				$e[] = 'El código postal no es correcto.';
			}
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
		wp_safe_redirect( $pedido->get_checkout_payment_url() );
		exit;
	}

	/* Apunta una petición de fuera de la zona: solo fecha, provincia y modelo, sin datos personales. */
	private static function apuntar_fuera( $prov, $modelo ) {
		$l     = get_option( self::FUERA, array() );
		$l     = is_array( $l ) ? $l : array();
		$ahora = time();
		$ult   = end( $l );
		if ( $ult && $ult['p'] === $prov && $ahora - (int) $ult['t'] < 600 ) {
			return; // el mismo formulario enviado varias veces
		}
		$l[] = array( 't' => $ahora, 'p' => $prov, 'm' => in_array( $modelo, self::MODELOS, true ) ? $modelo : '' );
		update_option( self::FUERA, array_slice( $l, -1000 ), false );
	}

	private static function informe_fuera() {
		$l = get_option( self::FUERA, array() );
		$l = is_array( $l ) ? $l : array();
		echo '<h2>Peticiones de fuera de la zona</h2>';
		if ( ! $l ) {
			echo '<p>Todavía nadie ha pedido una recogida desde fuera de la Comunidad Valenciana.</p>';
			return;
		}
		$desde = time() - 365 * DAY_IN_SECONDS;
		$c     = array();
		$mes   = array();
		foreach ( $l as $x ) {
			if ( (int) $x['t'] < $desde ) {
				continue;
			}
			$c[ $x['p'] ]   = ( $c[ $x['p'] ] ?? 0 ) + 1;
			$k              = wp_date( 'Y-m', (int) $x['t'] );
			$mes[ $k ]      = ( $mes[ $k ] ?? 0 ) + 1;
		}
		arsort( $c );
		krsort( $mes );
		echo '<p>Quién intenta pedir una recogida desde otras provincias en los últimos 12 meses. Solo se guarda la fecha, la provincia y el modelo, sin datos personales.</p>';
		echo '<table class="widefat striped" style="max-width:520px"><thead><tr><th>Provincia</th><th>Peticiones</th></tr></thead><tbody>';
		foreach ( $c as $p => $n ) {
			echo '<tr><td>' . esc_html( self::NOMBRES[ $p ] ?? $p ) . '</td><td>' . (int) $n . '</td></tr>';
		}
		echo '</tbody></table><p></p><table class="widefat striped" style="max-width:520px"><thead><tr><th>Mes</th><th>Peticiones</th></tr></thead><tbody>';
		foreach ( $mes as $k => $n ) {
			echo '<tr><td>' . esc_html( $k ) . '</td><td>' . (int) $n . '</td></tr>';
		}
		echo '</tbody></table><h3>Últimas 20</h3><ul>';
		foreach ( array_slice( array_reverse( $l ), 0, 20 ) as $x ) {
			echo '<li>' . esc_html( wp_date( 'd/m/Y H:i', (int) $x['t'] ) . ' · ' . ( self::NOMBRES[ $x['p'] ] ?? $x['p'] ) . ( $x['m'] ? ' · ' . $x['m'] : '' ) ) . '</li>';
		}
		echo '</ul>';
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

	/* Sin contra reembolso ni cheque: la recogida se paga por adelantado. */
	public static function solo_pago_previo( $g ) {
		$id = absint( get_query_var( 'order-pay' ) );
		$p  = $id ? wc_get_order( $id ) : false;
		if ( $p && ( $p->get_meta( self::DATOS ) || $p->get_meta( self::COBRO ) ) ) {
			unset( $g['cod'], $g['cheque'] );
		}
		return $g;
	}

	public static function gracias( $id ) {
		$p = wc_get_order( $id );
		if ( $p && $p->get_meta( self::DATOS ) && $p->is_paid() ) {
			echo '<p><b>Hemos recibido tu solicitud de recogida.</b> Te escribiremos por WhatsApp con la fecha y el número de seguimiento. Mientras tanto, embala la máquina completa: base, vaso y tapa.</p>';
		}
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
		foreach ( wc_get_orders( array( 'limit' => 5, 'status' => array( 'pending', 'failed', 'on-hold', 'processing', 'completed' ), 'meta_key' => '_mm_cobro_clave', 'meta_value' => $clave ) ) as $x ) { // phpcs:ignore WordPress.DB.SlowDBQuery
			if ( ! $pedido || $x->is_paid() ) {
				$pedido = $x;
			}
		}
		if ( $pedido && $pedido->is_paid() ) {
			self::pantalla( 'Ya está pagado', "<p>$que</p><p>Hemos recibido tu pago. Te avisaremos cuando salga el envío.</p>" );
		}
		if ( $pedido && $pedido->has_status( 'on-hold' ) ) {
			self::pantalla( 'Esperando tu transferencia', "<p>$que</p><p>Enviaremos el aparato en cuanto llegue.</p>" );
		}
		if ( ! $pulsa ) {
			self::pantalla( 'Pago antes del envío', "<p>$que</p><p style=\"font-size:1.6em\"><b>" . wp_kses_post( wc_price( $importe ) ) . '</b></p><form method="post"><button name="mm_ok" value="1">Pagar</button></form>' );
		}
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
		wp_safe_redirect( $pedido->get_checkout_payment_url() );
		exit;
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
		$medio = 'bacs' === $p->get_payment_method() ? 'transferencia' : 'tarjeta';
		if ( 'pagada' === $evento ) {
			$f      = $p->get_date_paid() ? $p->get_date_paid() : new WC_DateTime();
			$cuerpo = array( 'evento' => 'pagada', 'pedido' => (string) $p->get_id(), 'fPago' => $f->date( 'Y-m-d' ), 'medio' => $medio )
				+ array_diff_key( $d, array( 'pob' => 1 ) );
			$cuerpo['cp'] = $d['cp'] . ' ' . $d['pob'];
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
