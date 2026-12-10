BOT DE WHATSAPP — MASA UNIVERSITARIA (CONTROL Y ANTI-ESTAFAS, SIN IA)

IMPORTANTE
Este proyecto usa whatsapp-web.js, una biblioteca NO OFICIAL que automatiza WhatsApp Web.
No está respaldada por WhatsApp/Meta y puede incumplir sus condiciones o provocar restricciones/bloqueos de la cuenta.
Úsalo solo si aceptas ese riesgo, con un número dedicado y con permiso de los miembros del grupo.

QUÉ HACE
- Se conecta a una cuenta de WhatsApp mediante un código QR (sin IA ni claves de OpenAI).
- Registra automáticamente en data.json:
  * Quién invita/añade a cada nueva persona al grupo.
  * Cuándo entra o sale cada miembro, cuántas veces reingresa y su actividad en el grupo.
  * Reportes de estafa y vendedores verificados por administradores.
- Protección automática anti-estafas (AUTO_ANTI_SCAM=true):
  * Avisa automáticamente si una cuenta con riesgo alto, recién entrada o con reportes publica un mensaje vendiendo entradas o con métodos de pago sospechosos.
  * Alerta si un usuario previamente reportado vuelve a entrar al grupo, o si entra una cuenta con prefijo extranjero y sin foto de perfil.

COMANDOS EN EL GRUPO
Generales:
- !help (o !ayuda / !menu)
  Muestra el menú completo de comandos y consejos de compra segura.
- !yo
  Te dice a cuántas personas has invitado al grupo.
- !tiempo <número o @usuario>
  Muestra cuánto tiempo lleva esa persona en el grupo.

Compra Segura (100% por privado, sin crear grupos):
- !compra @vendedor
  Inicia una compra segura por mensajes privados:
  1. El bot escribe por privado al vendedor pidiéndole que adjunte la entrada (foto o PDF).
  2. Cuando el vendedor la envía, el bot la guarda y avisa por privado al comprador con el número del vendedor para hacer el Bizum/transferencia.
  3. El comprador paga y responde por privado al bot con !pagado (puede adjuntar captura).
  4. El bot envía un botón de confirmación (encuesta interactiva + opción SI/NO) por privado al número 34694311723 con los datos del comprador y vendedor.
  5. Al confirmar, el bot entrega la entrada por privado al comprador y avisa al vendedor.
  Comandos por privado con el bot: !pagado, !estado, !cancelar.
  Comandos del administrador por privado: pulsar el botón de la encuesta, o responder "SI CS-1", "NO CS-1", "!pendientes".

Anti-estafas:
- !estafa <número o @usuario> (aliases: !verificar, !check)
  Analiza el nivel de riesgo (BAJO, MEDIO, ALTO, CRÍTICO o VERIFICADO) revisando indicios de cuenta recién creada o desechable:
  * Antigüedad en el grupo
  * Foto de perfil visible o ausente
  * Estado/info de WhatsApp vacío o por defecto
  * Prefijo de país extranjero
  * Entrada por enlace vs añadido por alguien
  * Reingresos repetidos y baja participación
  * Reportes de otros miembros
- !nuevos (o !recientes)
  Lista a las personas que han entrado en las últimas 72 horas.
- !sospechosos
  Muestra los miembros del grupo con alertas activas o reportes.
- !reportar <número o @usuario> [motivo]
  Reporta a un posible estafador para avisar al resto del grupo.

Solo administradores del grupo:
- !fiable <número o @usuario>
  Marca a un vendedor como fiable/verificado. (Usa "!fiable quitar <usuario>" para retirarlo).
- !limpiar <número o @usuario>
  Borra los reportes acumulados de una persona.

NOTA SOBRE "CUENTAS RECIÉN CREADAS"
WhatsApp no comparte con nadie la fecha exacta en que se creó una cuenta de WhatsApp por privacidad.
Por eso el bot detecta los indicios reales de cuentas recién creadas o desechables (sin foto de perfil, estado por defecto, prefijo extranjero, recién entrada al grupo por enlace y sin actividad previa).

INSTALACIÓN EN WINDOWS
1. Instala Node.js LTS desde https://nodejs.org/ si aún no lo tienes.
2. (Opcional) Duplica .env.example, llámalo .env y pon GROUP_NAME=Masa Universitaria si quieres limitarlo solo a ese grupo.
3. Haz doble clic en INICIAR_WINDOWS.bat.
4. Escanea el QR desde WhatsApp > Dispositivos vinculados.
5. Escribe !help en el grupo para ver el menú completo.
