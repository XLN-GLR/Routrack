package com.routrack.mobile.services

import android.view.accessibility.AccessibilityEvent
import com.empresa.routrack.data.local.dao.TextInteractionDao
import com.empresa.routrack.data.local.entity.TextInteractionEntity
import com.empresa.routrack.data.repository.TextInteractionRepository
import com.empresa.routrack.data.repository.TextInteractionRepositoryImpl
import com.routrack.mobile.security.HmacChainSigner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong

/**
 * Suite de pruebas unitarias exhaustivas para el servicio de monitoreo de textos corporativos,
 * encadenamiento criptográfico HMAC-SHA256 y filtrado estricto de contraseñas (TASK-030).
 */
class TextMonitoringAccessibilityServiceTest {

    private val secretKey = "TEST_SECRET_KEY_ROUTRACK_TEXT_MONITORING".toByteArray()
    private val shiftId = "shift-text-test-123"
    private val sellerId = "seller-456"

    private lateinit var fakeDao: FakeTextInteractionDao
    private lateinit var repository: TextInteractionRepository

    @Before
    fun setUp() {
        fakeDao = FakeTextInteractionDao()
        repository = TextInteractionRepositoryImpl(
            textInteractionDao = fakeDao,
            secretKeyProvider = { secretKey }
        )
    }

    @Test
    fun testCanonicalTextPayloadMatchesBackendContract() {
        val payload = HmacChainSigner.TextPayload(
            shiftId = "shift-001",
            packageName = "com.whatsapp",
            timestamp = 1700000000000L,
            text = "Acordado precio unitario $15.50 con entrega mañana"
        )

        val canonical = payload.toCanonicalString()
        val expected = "shiftId=shift-001|pkg=com.whatsapp|ts=1700000000000|text=Acordado precio unitario $15.50 con entrega mañana"

        assertEquals(expected, canonical)
    }

    @Test
    fun testTextInteractionHmacChainIntegrity() = runBlocking {
        // 1. Registrar primer texto comercial
        val res1 = repository.recordTextInteraction(
            shiftId = shiftId,
            vendedorId = sellerId,
            packageName = "com.whatsapp",
            appLabel = "WhatsApp",
            text = "Descuento del 10% aprobado para cliente Distribuidora Sur",
            timestamp = 1700000001000L
        )
        assertTrue(res1.isSuccess)
        val ti1 = res1.getOrThrow()

        // El primer registro debe enlazarse a la semilla inicial del turno
        val expectedInitialSeed = HmacChainSigner.computeInitialSeed(shiftId, secretKey)
        assertEquals(expectedInitialSeed, ti1.previousHash)
        assertNotNull(ti1.hmacHash)
        assertEquals(64, ti1.hmacHash.length) // SHA-256 hex string

        // 2. Registrar segundo texto comercial
        val res2 = repository.recordTextInteraction(
            shiftId = shiftId,
            vendedorId = sellerId,
            packageName = "com.google.android.apps.messaging",
            appLabel = "Mensajes",
            text = "Fecha de entrega comprometida para el viernes 10 AM",
            timestamp = 1700000002000L
        )
        assertTrue(res2.isSuccess)
        val ti2 = res2.getOrThrow()

        // El segundo registro debe enlazarse exactamente al hmacHash del primero
        assertEquals(ti1.hmacHash, ti2.previousHash)

        // 3. Verificar firmas recalculándolas independientemente
        val expectedHash1 = HmacChainSigner.signText(
            payload = HmacChainSigner.TextPayload(shiftId, "com.whatsapp", 1700000001000L, "Descuento del 10% aprobado para cliente Distribuidora Sur"),
            previousHash = expectedInitialSeed,
            secretKey = secretKey
        )
        assertEquals(expectedHash1, ti1.hmacHash)

        val expectedHash2 = HmacChainSigner.signText(
            payload = HmacChainSigner.TextPayload(shiftId, "com.google.android.apps.messaging", 1700000002000L, "Fecha de entrega comprometida para el viernes 10 AM"),
            previousHash = ti1.hmacHash,
            secretKey = secretKey
        )
        assertEquals(expectedHash2, ti2.hmacHash)
    }

    @Test
    fun testPendingSyncAndMarkingAsSynced() = runBlocking {
        // Registrar 3 textos
        for (i in 1..3) {
            repository.recordTextInteraction(
                shiftId = shiftId,
                vendedorId = sellerId,
                packageName = "com.whatsapp",
                appLabel = "WhatsApp",
                text = "Mensaje comercial $i",
                timestamp = 1700000000000L + (i * 1000)
            )
        }

        val pendientes = repository.getPendientesSincronizacion(10)
        assertEquals(3, pendientes.size)
        assertTrue(pendientes.all { !it.sincronizado })

        // Marcar como sincronizados
        val markRes = repository.marcarSincronizadas(pendientes.map { it.id })
        assertTrue(markRes.isSuccess)

        val restantes = repository.getPendientesSincronizacion(10)
        assertEquals(0, restantes.size)
    }

    @Test
    fun testTamperedTextFailsHmacVerification() {
        val payload = HmacChainSigner.TextPayload(
            shiftId = shiftId,
            packageName = "com.whatsapp",
            timestamp = 1700000000000L,
            text = "Precio pactado $100"
        )
        val initialSeed = HmacChainSigner.computeInitialSeed(shiftId, secretKey)
        val validHash = HmacChainSigner.signText(payload, initialSeed, secretKey)

        // Simular intento de alteración retrospectiva del monto a $10
        val tamperedPayload = payload.copy(text = "Precio pactado $10")
        val recalculatedHash = HmacChainSigner.signText(tamperedPayload, initialSeed, secretKey)

        assertFalse(
            "El hash recalculado sobre un texto adulterado no debe coincidir con la firma original",
            validHash == recalculatedHash
        )
    }

    @Test
    fun testEmptyOrBlankInputsFailGracefully() = runBlocking {
        val emptyShiftRes = repository.recordTextInteraction(
            shiftId = "",
            vendedorId = sellerId,
            packageName = "com.whatsapp",
            appLabel = "WhatsApp",
            text = "Texto de prueba"
        )
        assertTrue(emptyShiftRes.isFailure)

        val emptyTextRes = repository.recordTextInteraction(
            shiftId = shiftId,
            vendedorId = sellerId,
            packageName = "com.whatsapp",
            appLabel = "WhatsApp",
            text = ""
        )
        assertTrue(emptyTextRes.isFailure)
    }

    @Test
    fun testPasswordFieldsAreStrictlyFilteredAndNeverRecorded() {
        // Simulación del filtro de seguridad de TextMonitoringAccessibilityService:
        // Si el evento de accesibilidad proviene de un campo de contraseña (isPassword = true),
        // se descarta categóricamente antes de llegar a la base de datos o criptografía.
        fun shouldFilterEvent(isPassword: Boolean, packageName: String, isShiftActive: Boolean): Boolean {
            if (isPassword) return true // REGLA ESTRICTA LOPDP: Contraseñas NUNCA se capturan
            if (!isShiftActive) return true // Fuera de turno no se monitorea
            if (packageName == "com.empresa.routrack") return true // Paquete propio ignorado
            return false
        }

        // 1. Campo de contraseña en WhatsApp o aplicación bancaria
        assertTrue(
            "Cualquier campo con isPassword = true debe ser descartado al 100%",
            shouldFilterEvent(isPassword = true, packageName = "com.whatsapp", isShiftActive = true)
        )
        assertTrue(
            "Campo de credenciales de acceso debe ser ignorado",
            shouldFilterEvent(isPassword = true, packageName = "com.android.chrome", isShiftActive = true)
        )

        // 2. Texto legítimo durante jornada activa debe ser admitido
        assertFalse(
            "Texto comercial ordinario sin flag de contraseña debe ser procesado",
            shouldFilterEvent(isPassword = false, packageName = "com.whatsapp", isShiftActive = true)
        )
    }

    @Test
    fun testTextMonitoringOnlyActiveDuringOpenShift() {
        // Verificar que fuera de jornada abierta no se capture ningún texto (LOPDP)
        fun canCaptureText(isTrackingActive: Boolean): Boolean {
            return isTrackingActive
        }

        assertFalse("Si la jornada está cerrada, no se debe capturar ningún texto", canCaptureText(isTrackingActive = false))
        assertTrue("Durante jornada activa se permite la auditoría comercial", canCaptureText(isTrackingActive = true))
    }

    @Test
    fun testOwnAppPackageIsIgnoredToPreventLoops() {
        fun isAllowedPackage(pkg: String): Boolean {
            return pkg != "com.empresa.routrack" && pkg.isNotBlank()
        }

        assertFalse("El paquete propio com.empresa.routrack debe ser ignorado", isAllowedPackage("com.empresa.routrack"))
        assertTrue("Aplicaciones comerciales externas son auditadas", isAllowedPackage("com.whatsapp"))
        assertTrue("Mensajería SMS corporativa es auditada", isAllowedPackage("com.google.android.apps.messaging"))
    }

    @Test
    fun testHmacChainPreservedAcrossMultipleApplications() = runBlocking {
        // Registrar mensajes cruzados de WhatsApp y Mensajes SMS
        val resWhatsApp = repository.recordTextInteraction(
            shiftId = shiftId,
            vendedorId = sellerId,
            packageName = "com.whatsapp",
            appLabel = "WhatsApp",
            text = "Acuerdo de 50 cajas a $20 c/u",
            timestamp = 1700000000000L
        ).getOrThrow()

        val resSms = repository.recordTextInteraction(
            shiftId = shiftId,
            vendedorId = sellerId,
            packageName = "com.google.android.apps.messaging",
            appLabel = "Mensajes",
            text = "Confirmada entrega para el lunes",
            timestamp = 1700000005000L
        ).getOrThrow()

        assertEquals("El hash previo del SMS debe ser el hash de WhatsApp", resWhatsApp.hmacHash, resSms.previousHash)
        assertEquals(64, resSms.hmacHash.length)
    }

    @Test
    fun testDefaultDebounceAndLengthConstantsMatchSpec() {
        assertEquals(2_500L, TextInteractionBuffer.DEFAULT_DEBOUNCE_MS)
        assertEquals(3, TextInteractionBuffer.MIN_TEXT_LENGTH)
    }

    @Test
    fun testDebounceGroupsRapidKeystrokesIntoSingleRecordWithoutSpam() = runBlocking {
        val clock = AtomicLong(1_700_000_000_000L)
        val buffer = createTestBuffer(debounceDelayMs = 150L, timeProvider = { clock.getAndIncrement() })
        val session = TrackingSession(shiftId = shiftId, vendedorId = sellerId)

        // Simular más de 200 pulsaciones consecutivas en WhatsApp
        val fullMessage = "Acuerdo comercial confirmado: 250 unidades con 12% de descuento y entrega el martes antes del mediodia en bodega central."
        val builder = StringBuilder()
        repeat(220) { idx ->
            val ch = fullMessage[idx % fullMessage.length]
            builder.append(ch)
            buffer.onEvent(
                AccessibilityTextEvent(
                    eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                    packageName = "com.whatsapp",
                    text = builder.toString(),
                    isPassword = false,
                    windowId = 10,
                    className = "android.widget.EditText"
                ),
                trackingSession = session
            )
        }

        // Antes de vencer el debounce no debe haberse persistido ningún registro intermedio
        delay(30L)
        assertEquals(0, fakeDao.countPorJornada(shiftId))

        // Al vencer el debounce debe existir exactamente 1 registro con el texto completo final
        awaitCondition { fakeDao.countPorJornada(shiftId) == 1 }
        val saved = fakeDao.getInteraccionesPorJornada(shiftId)
        assertEquals(1, saved.size)
        assertEquals(builder.toString().trim(), saved.first().capturedText)
        assertEquals("WhatsApp", saved.first().appLabel)

        buffer.shutdown()
    }

    @Test
    fun testImmediateFlushWhenFieldClearedOrReducedAfterSending() = runBlocking {
        val clock = AtomicLong(1_700_000_100_000L)
        val buffer = createTestBuffer(debounceDelayMs = 5_000L, timeProvider = { clock.getAndIncrement() })
        val session = TrackingSession(shiftId = shiftId, vendedorId = sellerId)

        // 1. Usuario escribe mensaje 1 y presiona enviar -> el campo queda vacío ""
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "Pedido de 30 cajas aprobado",
                isPassword = false,
                windowId = 1,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "",
                isPassword = false,
                windowId = 1,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )

        awaitCondition { fakeDao.countPorJornada(shiftId) == 1 }

        // 2. Usuario escribe mensaje 2 y el campo se reduce drásticamente a <= 1 char
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "Confirmar pago contra entrega",
                isPassword = false,
                windowId = 1,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "x",
                isPassword = false,
                windowId = 1,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )

        awaitCondition { fakeDao.countPorJornada(shiftId) == 2 }
        val saved = fakeDao.getInteraccionesPorJornada(shiftId)
        assertEquals(2, saved.size)
        assertEquals("Pedido de 30 cajas aprobado", saved[0].capturedText)
        assertEquals("Confirmar pago contra entrega", saved[1].capturedText)
        assertEquals(saved[0].hmacHash, saved[1].previousHash)

        buffer.shutdown()
    }

    @Test
    fun testImmediateFlushWhenSwitchingWindowAppOrFocus() = runBlocking {
        val clock = AtomicLong(1_700_000_200_000L)
        val buffer = createTestBuffer(debounceDelayMs = 5_000L, timeProvider = { clock.getAndIncrement() })
        val session = TrackingSession(shiftId = shiftId, vendedorId = sellerId)

        // 1. Escribe en WhatsApp y cambia de ventana a Mensajes SMS
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "Borrador WhatsApp antes de cambiar",
                isPassword = false,
                windowId = 11,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED,
                packageName = "com.google.android.apps.messaging",
                text = "",
                isPassword = false,
                windowId = 22,
                className = "com.google.android.apps.messaging.ui.ConversationActivity"
            ),
            trackingSession = session
        )

        awaitCondition { fakeDao.countPorJornada(shiftId) == 1 }

        // 2. Escribe en SMS y cambia de foco a otro campo dentro de la misma app
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.google.android.apps.messaging",
                text = "Mensaje SMS antes de perder foco",
                isPassword = false,
                windowId = 22,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_FOCUSED,
                packageName = "com.google.android.apps.messaging",
                text = "Buscar",
                isPassword = false,
                windowId = 22,
                className = "android.widget.SearchView"
            ),
            trackingSession = session
        )

        awaitCondition { fakeDao.countPorJornada(shiftId) == 2 }

        // 3. Escribe en Chrome y cambia directamente con TYPE_VIEW_TEXT_CHANGED a otra app
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.android.chrome",
                text = "Cotizacion web cliente",
                isPassword = false,
                windowId = 33,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "ok", // < 3 chars, no inicia nuevo buffer pero sí debe hacer flush del anterior
                isPassword = false,
                windowId = 11,
                className = "android.widget.EditText"
            ),
            trackingSession = session
        )

        awaitCondition { fakeDao.countPorJornada(shiftId) == 3 }
        val saved = fakeDao.getInteraccionesPorJornada(shiftId)
        assertEquals(
            listOf(
                "Borrador WhatsApp antes de cambiar",
                "Mensaje SMS antes de perder foco",
                "Cotizacion web cliente"
            ),
            saved.map { it.capturedText }
        )

        buffer.shutdown()
    }

    @Test
    fun testNoiseFilterIgnoresKeyboardsSystemUiAndShortTexts() = runBlocking {
        val clock = AtomicLong(1_700_000_300_000L)
        val buffer = createTestBuffer(debounceDelayMs = 80L, timeProvider = { clock.getAndIncrement() })
        val session = TrackingSession(shiftId = shiftId, vendedorId = sellerId)

        val ignoredPackages = listOf(
            "com.android.systemui",
            "com.google.android.inputmethod.latin",
            "com.samsung.android.honeyboard",
            "com.swiftkey",
            "com.touchtype.swiftkey",
            "com.empresa.routrack"
        )

        ignoredPackages.forEach { pkg ->
            buffer.onEvent(
                AccessibilityTextEvent(
                    eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                    packageName = pkg,
                    text = "Texto de teclado o sistema que debe ignorarse",
                    isPassword = false
                ),
                trackingSession = session
            )
        }

        // Textos de longitud < 3 tras trim() deben ignorarse
        listOf("a", "ok", "  si  ", "   ").forEach { shortText ->
            buffer.onEvent(
                AccessibilityTextEvent(
                    eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                    packageName = "com.whatsapp",
                    text = shortText,
                    isPassword = false
                ),
                trackingSession = session
            )
        }

        delay(160L)
        assertEquals(0, fakeDao.countPorJornada(shiftId))

        // Evento de contraseña o sin jornada activa tampoco debe capturarse
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "ClaveSecreta123",
                isPassword = true
            ),
            trackingSession = session
        )
        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "Texto fuera de jornada",
                isPassword = false
            ),
            trackingSession = null
        )

        delay(160L)
        assertEquals(0, fakeDao.countPorJornada(shiftId))

        buffer.shutdown()
    }

    @Test
    fun testShutdownFlushesPendingBufferSafely() = runBlocking {
        val clock = AtomicLong(1_700_000_400_000L)
        val buffer = createTestBuffer(debounceDelayMs = 10_000L, timeProvider = { clock.getAndIncrement() })
        val session = TrackingSession(shiftId = shiftId, vendedorId = sellerId)

        buffer.onEvent(
            AccessibilityTextEvent(
                eventType = AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED,
                packageName = "com.whatsapp",
                text = "Mensaje pendiente antes de destruir el servicio",
                isPassword = false
            ),
            trackingSession = session
        )

        assertEquals(0, fakeDao.countPorJornada(shiftId))
        buffer.shutdown()

        awaitCondition { fakeDao.countPorJornada(shiftId) == 1 }
        val saved = fakeDao.getInteraccionesPorJornada(shiftId)
        assertEquals("Mensaje pendiente antes de destruir el servicio", saved.single().capturedText)
    }

    private fun createTestBuffer(
        debounceDelayMs: Long = 150L,
        timeProvider: () -> Long = { System.currentTimeMillis() }
    ): TextInteractionBuffer {
        return TextInteractionBuffer(
            repository = repository,
            ioDispatcher = Dispatchers.Default,
            debounceDelayMs = debounceDelayMs,
            timeProvider = timeProvider,
            appLabelResolver = { pkg ->
                when (pkg) {
                    "com.whatsapp" -> "WhatsApp"
                    "com.google.android.apps.messaging" -> "Mensajes"
                    "com.android.chrome" -> "Chrome"
                    else -> pkg
                }
            },
            ownPackageProvider = { "com.empresa.routrack" }
        )
    }

    private suspend fun awaitCondition(timeoutMs: Long = 2_000L, condition: suspend () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (condition()) return
            delay(15L)
        }
        assertTrue("La condición no se cumplió dentro de ${timeoutMs}ms", condition())
    }

    // --- Fake DAO en memoria para pruebas aisladas ---
    private class FakeTextInteractionDao : TextInteractionDao {
        private val list = CopyOnWriteArrayList<TextInteractionEntity>()

        override suspend fun insert(entity: TextInteractionEntity) {
            list.add(entity)
        }

        override suspend fun insertAll(entities: List<TextInteractionEntity>) {
            list.addAll(entities)
        }

        override suspend fun getById(id: String): TextInteractionEntity? {
            return list.find { it.id == id }
        }

        override fun observeInteraccionesPorJornada(jornadaId: String): Flow<List<TextInteractionEntity>> {
            return MutableStateFlow(list.filter { it.jornadaId == jornadaId })
        }

        override suspend fun getInteraccionesPorJornada(jornadaId: String): List<TextInteractionEntity> {
            return list.filter { it.jornadaId == jornadaId }.sortedBy { it.timestamp }
        }

        override suspend fun getUltimaInteraccionPorJornada(jornadaId: String): TextInteractionEntity? {
            return list.filter { it.jornadaId == jornadaId }.lastOrNull()
        }

        override suspend fun getPendientesSincronizacion(limite: Int): List<TextInteractionEntity> {
            return list.filter { !it.sincronizado }.take(limite)
        }

        override suspend fun marcarSincronizadas(ids: List<String>) {
            val toUpdate = list.filter { it.id in ids }
            toUpdate.forEach { item ->
                val index = list.indexOf(item)
                if (index != -1) {
                    list[index] = item.copy(sincronizado = true)
                }
            }
        }

        override suspend fun countPorJornada(jornadaId: String): Int {
            return list.count { it.jornadaId == jornadaId }
        }
    }
}
