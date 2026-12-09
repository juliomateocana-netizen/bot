# bank-alert-bot

Arranque: run.bat.

## Acceso

El bot es privado. Quien no este en la lista recibe "Acceso denegado. Introduzca
código de vinculación." y no puede hacer nada.

El primer usuario que abre el bot pasa a ser el dueño. Solo el dueño puede:

- /add @usuario  dar acceso, indicando despues cuantos dias dura
- /del @usuario  retirarlo en el acto
- /lista  ver quien tiene acceso, cuantos dias le quedan y hasta cuando

Un nombre autorizado guarda ademas su id en cuanto escribe, y ese id queda
vinculado al nombre. Por eso /del @usuario revoca tambien el id: no hay forma de
seguir dentro cambiando de alias ni habiendo escrito antes.

## Caducidad del acceso

/add pide siempre el numero de dias (1 a 3650). El acceso se guarda con fecha de
fin y en cuanto pasa, el bot lo revoca solo en el primer mensaje que reciba:
vuelve a recibir "Acceso denegado". /lista muestra los dias restantes y la fecha.

## Inicio

/start da un mensaje corto de presentacion y los cuatro bancos en botones. Nada
de listas de comandos: se entra por el banco y desde ahi a sus documentos.

## Chat limpio

Al pulsar un boton, el mensaje con los botones se borra y se sustituye por el
paso siguiente. En los flujos, cada respuesta borra el mensaje del usuario y la
pregunta anterior antes de mandar la siguiente. Al final del envio no queda
nada intermedio en el chat.

## Panel dentro de Telegram

La app necesita URL https. En local:

1. Ejecuta run.bat y deja la ventana abierta.
2. Ejecuta tunel.bat, espera la linea https://xxxx.trycloudflare.com.
3. Pega esa URL en GATE_URL del .env y reinicia el bot.

A partir de ahi, /start trae el boton "Abrir panel" y Telegram pone ademas
"Abrir panel" abajo, al lado del campo de mensaje. El panel abre dentro de
Telegram con los bancos, vista previa y envio.

El panel inyecta un update real en la cola del bot, asi que los flujos,
validaciones y reintentos se comportan igual que escritos a mano. Si el usuario
no esta autorizado o le caduco el acceso, el panel devuelve acceso denegado.

## Salida de correo

Dos vias, por banco:

1. API de Brevo (la mas fiable). Clave xkeysib- por /setup. Va por 443.
2. SMTP de Gmail. Recorre smtp.gmail.com y smtp.googlemail.com, puertos 587,
   465, 25 y 2525, con IPv4 forzada y hasta 3 intentos por combinacion.

Cuando un envio falla, el error trae un boton "Reintentar" que repite el mismo
envio con los mismos datos, sin rehacer el flujo.

/probar hace el diagnostico (IPv4, IPv6, TCP, TLS, AUTH) de cada banco sin
enviar nada. smtp.bat lo mismo desde consola.

## Avatar del remitente

Gmail no usa el HTML para el avatar: usa la foto de perfil de la cuenta de
Google que envia. Para que salga el logo, entra en la cuenta del remitente,
Foto de perfil, y sube el logo del banco.

## Plantillas

El correo es solo mensaje: logo solo (sin nombre duplicado), saludo y parrafos.
Los datos van en el PDF adjunto.

El logo va por URL remota dentro del HTML, no incrustado ni adjunto. Asi el
cliente de correo no muestra un archivo de imagen sin nombre junto al PDF: el
unico adjunto es el justificante.

- sesion: pide ciudad. PDF de dos paginas: la sesion escueta y la politica.
- agente: ficha del agente que llama. NO pide ciudad. Solo DNI.
- transferencia: justificante RETENIDO. IBAN y nombre de titular y beneficiario,
  despues importe.
- bizum: justificante RETENIDO. Movil y nombre de titular y beneficiario,
  despues importe.

Los PDF de transferencia y bizum llevan dos paginas: la operacion y una segunda
de prevencion en letra pequena corrida.

Todos los PDF llevan en la ultima linea del pie el aviso de que no se asuste si
le llama un numero que empieza por 6, con el numero del apartado.

## Numeros

phone = atencion al cliente, empieza por 9. phone_apartado = numero del
apartado de prevencion, empieza por 6. Se editan en config.py.

## Enlaces

El boton usa la clave "web" de cada banco en config.py.
Santander apunta a https://www.bancosantander.es/particulares/

## Logo

Cada banco usa la URL de la clave "logo" en config.py. Kutxabank y Unicaja usan
sus PNG, tanto en el correo como en la cabecera del PDF. Si la descarga falla,
logo.py dibuja el nombre del banco con el color corporativo.

El archivo se cachea con un hash de la URL en el nombre: si cambias el logo en
config.py, se descarga el nuevo y no se sirve el viejo.

En el correo el logo va solo, a 158 px, sin texto al lado. En el PDF se dibuja
con 6,4 mm de alto como maximo y 30 mm de ancho, siempre con la proporcion real
del archivo.

## Mantenimiento

Kutxabank esta bloqueado (mantenimiento=True). Aparece con candado en el inicio
y, al pulsarlo, no abre el menu: solo avisa de que no se puede usar. En las
listas de bancos del panel y de los comandos ni siquiera aparece, asi que no se
puede seleccionar. Para reactivar: False.

## Remitente por banco

/setup. /diag muestra el estado de los cuatro.

Claves cargadas: Santander, Kutxabank (rhee hmna onss ubve) y Unicaja
(yazg edcb rjtu dihn), cada una con su remitente *.noreply.online@gmail.com.

## Red

red.bat comprueba DNS, TCP, HTTPS y TLS contra Telegram. smtp.bat lo mismo
contra el servidor de correo, con IPv4 e IPv6 por separado.
httpx queda fijado a 0.27.x porque la 0.28 rompe el TLS de Telegram.