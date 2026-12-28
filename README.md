# Lector QR AFIP / ARCA

Aplicación web 100% frontend diseñada para agilizar el control y la conciliación de comprobantes electrónicos de Argentina (AFIP / ARCA). Permite cruzar en tiempo real las facturas escaneadas mediante su código QR contra los reportes descargados de **Mis Comprobantes** (Excel o CSV) y exportar el resultado listo para su carga en sistemas contables como **Holistor**.

---

## ¿Qué hace el sistema?

1. **Carga de reportes oficiales:** Importa archivos `.xlsx`, `.xls` o `.csv` con la estructura oficial de 30 columnas de ARCA (*Mis Comprobantes*).
2. **Escaneo de QR en tiempo real:** Utiliza la cámara del celular o computadora para leer el código QR de la factura, decodificar sus datos en formato Base64 y evitar duplicados.
3. **Cruce automático de comprobantes:** Compara cada factura escaneada contra la planilla cargada utilizando el **CAE** (o como respaldo, la combinación de Tipo, Punto de Venta y Número) y asigna un estado:
   * **`PENDIENTE`**: Comprobante presente en el archivo de ARCA, aún no escaneado.
   * **`COINCIDE`**: Escaneado y verificado sin diferencias de importe.
   * **`DIFERENCIA`**: Encontrado en ARCA, pero con diferencia entre el importe de la planilla y el del QR.
   * **`NO_EN_AFIP`**: Comprobante escaneado que no figura en el archivo cargado (se agrega automáticamente a la tabla).
4. **Edición y filtrado en pantalla:** Permite filtrar por cualquier columna y editar celdas directamente en la tabla antes de exportar.
5. **Agenda inteligente de proveedores:** Aprende automáticamente los nombres y CUITs de los emisores a partir de los archivos cargados y permite asignar, buscar, editar o eliminar proveedores nuevos.
6. **Exportación:** Descarga los comprobantes visibles/filtrados en formato **Excel (`.xlsx`)** o **CSV (`.csv`)** respetando el formato oficial de ARCA (separador `;`, fechas ISO y decimales con coma).

---

## ¿Dónde se guardan los datos? (Privacidad)

Esta aplicación funciona **completamente en el navegador del usuario** (sin backend ni base de datos externa):

* **Archivos Excel/CSV y facturas escaneadas:** Se procesan únicamente en la memoria temporal de la pestaña abierta. **Ningún archivo ni dato fiscal se sube a internet ni a servidores externos.** Al cerrar o recargar la página, la tabla de comprobantes se limpia.
* **Agenda de Proveedores:** Se guarda de forma persistente en el **`localStorage`** del navegador bajo la clave `lector_qr_proveedores_v2`.
  * Los proveedores guardados permanecen disponibles para los meses siguientes aunque se cierre el navegador o se apague el equipo.
  * **Importante:** El almacenamiento es local por **dispositivo y navegador** (lo guardado en la PC no se sincroniza automáticamente con el celular, y se pierde si se borran los datos del navegador o se usa en modo incógnito).

---

## Tecnologías utilizadas

* **Vite** + **JavaScript (ES Modules)**
* **Tailwind CSS** (estilos)
* **SheetJS (`xlsx`)** para lectura y exportación de archivos Excel y CSV
* **`html5-qrcode`** para lectura de códigos QR desde la cámara

---

## Instalación y uso local

```bash
# 1. Instalar dependencias
npm install

# 2. Iniciar entorno de desarrollo
npm run dev

# 3. Compilar para producción
npm run build
```

---

## Recomendaciones para pruebas en celular

* La aplicación debe ejecutarse bajo **HTTPS** (por ejemplo, desplegada en Vercel) para que el navegador habilite el acceso a la cámara.
* Si se comparte el enlace por WhatsApp, abrirlo directamente en **Chrome** (Android) o **Safari** (iOS), ya que el navegador interno de WhatsApp puede bloquear la cámara o las descargas de archivos `.csv`.
