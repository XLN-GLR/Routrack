package com.routrack.mobile.data.repository

import com.empresa.routrack.data.local.dao.BitacoraAuditoriaDao
import com.empresa.routrack.data.local.dao.JornadaDao
import com.empresa.routrack.data.local.dao.UbicacionGpsDao
import com.empresa.routrack.data.local.dao.VisitaDao
import com.empresa.routrack.data.local.entity.BitacoraAuditoriaEntity
import com.empresa.routrack.data.local.entity.JornadaEntity
import com.empresa.routrack.data.local.entity.UbicacionGpsEntity
import com.empresa.routrack.data.local.entity.VisitaEntity
import com.empresa.routrack.data.repository.AuthRepository
import com.empresa.routrack.data.repository.UserProfile
import com.empresa.routrack.data.repository.UserRole
import com.empresa.routrack.data.repository.UserSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

class SyncRepositoryImplTest {

    private data class CapturedRequest(
        val url: String,
        val headers: Map<String, String>,
        val body: String
    )

    private class FakeHttpTransport(
        private val handler: (url: String, headers: Map<String, String>, body: String) -> HttpResponse
    ) : HttpTransport {
        val requests = mutableListOf<CapturedRequest>()

        override fun post(
            url: String,
            headers: Map<String, String>,
            jsonBody: String,
            timeoutMs: Int
        ): HttpResponse {
            requests.add(CapturedRequest(url, headers, jsonBody))
            return handler(url, headers, jsonBody)
        }
    }

    private class FakeAuthRepository : AuthRepository {
        override suspend fun login(email: String, password: String): Result<UserProfile> =
            Result.failure(UnsupportedOperationException())

        override suspend fun logout(): Result<Unit> = Result.success(Unit)

        override suspend fun getCurrentSession(): UserSession = UserSession(
            userId = "seller-001",
            email = "seller@routrack.ec",
            accessToken = "fake-jwt",
            role = UserRole.VENDEDOR
        )

        override suspend fun getUserProfile(userId: String): Result<UserProfile?> = Result.success(null)
        override suspend fun getCachedOrganizationId(): String = "org-001"
    }

    private class InMemoryUbicacionDao : UbicacionGpsDao {
        val items = CopyOnWriteArrayList<UbicacionGpsEntity>()
        override suspend fun insert(ubicacion: UbicacionGpsEntity) { items.add(ubicacion) }
        override suspend fun insertAll(ubicaciones: List<UbicacionGpsEntity>) { items.addAll(ubicaciones) }
        override suspend fun getById(id: String): UbicacionGpsEntity? = items.find { it.id == id }
        override fun observeUbicacionesPorJornada(jornadaId: String): Flow<List<UbicacionGpsEntity>> =
            flowOf(items.filter { it.jornadaId == jornadaId })
        override suspend fun getUbicacionesPorJornada(jornadaId: String): List<UbicacionGpsEntity> =
            items.filter { it.jornadaId == jornadaId }.sortedBy { it.timestampCaptura }
        override fun observeUltimaUbicacion(jornadaId: String): Flow<UbicacionGpsEntity?> = flowOf(items.lastOrNull())
        override suspend fun getUltimaUbicacion(jornadaId: String): UbicacionGpsEntity? = items.lastOrNull()
        override fun observeTotalPuntosPorJornada(jornadaId: String): Flow<Int> = flowOf(items.size)
        override suspend fun countPorJornada(jornadaId: String): Int = items.count { it.jornadaId == jornadaId }
        override suspend fun countTotal(): Int = items.size
        override suspend fun getPendientesSincronizacion(): List<UbicacionGpsEntity> = items.filter { !it.sincronizado }
        override suspend fun getPendientesSincronizacion(limite: Int): List<UbicacionGpsEntity> =
            items.filter { !it.sincronizado }.take(limite)
        override suspend fun getPendientesPorJornada(jornadaId: String): List<UbicacionGpsEntity> =
            items.filter { it.jornadaId == jornadaId && !it.sincronizado }
        override suspend fun getPendientesPorJornada(jornadaId: String, limite: Int): List<UbicacionGpsEntity> =
            items.filter { it.jornadaId == jornadaId && !it.sincronizado }.take(limite)
        override suspend fun marcarSincronizadas(ids: List<String>) {
            items.replaceAll { if (it.id in ids) it.copy(sincronizado = true) else it }
        }
        override suspend fun purgarSincronizadasAntiguas(umbralTimestamp: Long): Int = 0
        override suspend fun deletePorJornada(jornadaId: String) { items.removeAll { it.jornadaId == jornadaId } }
    }

    private class InMemoryVisitaDao : VisitaDao {
        val items = CopyOnWriteArrayList<VisitaEntity>()
        override suspend fun insert(visita: VisitaEntity) { items.add(visita) }
        override suspend fun update(visita: VisitaEntity) {
            val idx = items.indexOfFirst { it.id == visita.id }
            if (idx >= 0) items[idx] = visita
        }
        override suspend fun getById(id: String): VisitaEntity? = items.find { it.id == id }
        override fun observeVisitasPorJornada(jornadaId: String): Flow<List<VisitaEntity>> =
            flowOf(items.filter { it.jornadaId == jornadaId })
        override suspend fun getVisitasPorJornada(jornadaId: String): List<VisitaEntity> =
            items.filter { it.jornadaId == jornadaId }
        override suspend fun getPendientesSincronizacion(limite: Int): List<VisitaEntity> =
            items.filter { !it.sincronizado }.take(limite)
        override suspend fun registrarCheckOut(
            id: String,
            checkOutTime: Long,
            checkOutLat: Double,
            checkOutLng: Double,
            observaciones: String?,
            acuerdosJson: String?
        ) {
            val idx = items.indexOfFirst { it.id == id }
            if (idx >= 0) {
                items[idx] = items[idx].copy(
                    checkOutTime = checkOutTime,
                    checkOutLat = checkOutLat,
                    checkOutLng = checkOutLng,
                    observaciones = observaciones,
                    acuerdosJson = acuerdosJson,
                    sincronizado = false
                )
            }
        }
        override suspend fun marcarSincronizadas(ids: List<String>) {
            items.replaceAll { if (it.id in ids) it.copy(sincronizado = true) else it }
        }
        override suspend fun countPorJornada(jornadaId: String): Int = items.count { it.jornadaId == jornadaId }
        override suspend fun deleteById(id: String) { items.removeAll { it.id == id } }
    }

    private class InMemoryAuditoriaDao : BitacoraAuditoriaDao {
        val items = CopyOnWriteArrayList<BitacoraAuditoriaEntity>()
        override suspend fun insert(evento: BitacoraAuditoriaEntity) { items.add(evento) }
        override suspend fun insertAll(eventos: List<BitacoraAuditoriaEntity>) { items.addAll(eventos) }
        override suspend fun getById(id: String): BitacoraAuditoriaEntity? = items.find { it.id == id }
        override suspend fun getUltimoEventoPorJornada(jornadaId: String): BitacoraAuditoriaEntity? =
            items.filter { it.jornadaId == jornadaId }.lastOrNull()
        override suspend fun getEventosPorJornada(jornadaId: String): List<BitacoraAuditoriaEntity> =
            items.filter { it.jornadaId == jornadaId }
        override fun observeEventosPorJornada(jornadaId: String): Flow<List<BitacoraAuditoriaEntity>> =
            MutableStateFlow(items.filter { it.jornadaId == jornadaId })
        override suspend fun getPendientesSincronizacion(): List<BitacoraAuditoriaEntity> = items.filter { !it.sincronizado }
        override suspend fun getPendientesSincronizacion(limite: Int): List<BitacoraAuditoriaEntity> =
            items.filter { !it.sincronizado }.take(limite)
        override suspend fun getPendientesPorJornada(jornadaId: String): List<BitacoraAuditoriaEntity> =
            items.filter { it.jornadaId == jornadaId && !it.sincronizado }
        override suspend fun getPendientesPorJornada(jornadaId: String, limite: Int): List<BitacoraAuditoriaEntity> =
            items.filter { it.jornadaId == jornadaId && !it.sincronizado }.take(limite)
        override suspend fun marcarSincronizados(ids: List<String>) {
            items.replaceAll { if (it.id in ids) it.copy(sincronizado = true) else it }
        }
        override suspend fun deletePorJornada(jornadaId: String) { items.removeAll { it.jornadaId == jornadaId } }
    }

    private class InMemoryJornadaDao : JornadaDao {
        val items = CopyOnWriteArrayList<JornadaEntity>()
        override suspend fun insert(jornada: JornadaEntity) { items.add(jornada) }
        override suspend fun update(jornada: JornadaEntity) {
            val idx = items.indexOfFirst { it.id == jornada.id }
            if (idx >= 0) items[idx] = jornada
        }
        override suspend fun getById(id: String): JornadaEntity? = items.find { it.id == id }
        override suspend fun getJornadaActiva(): JornadaEntity? =
            items.firstOrNull { it.estado == JornadaEntity.ESTADO_EN_CURSO }
        override fun observeJornadaActiva(): Flow<JornadaEntity?> = flowOf(null)
        override suspend fun getJornadaActivaPorVendedor(vendedorId: String): JornadaEntity? =
            items.firstOrNull { it.vendedorId == vendedorId && it.estado == JornadaEntity.ESTADO_EN_CURSO }
        override fun observeJornadaActivaPorVendedor(vendedorId: String): Flow<JornadaEntity?> = flowOf(null)
        override suspend fun getJornadasPendientesSincronizacion(): List<JornadaEntity> =
            items.filter { !it.sincronizado }
        override suspend fun getPendientesSincronizacion(limite: Int): List<JornadaEntity> =
            items.filter { !it.sincronizado }.take(limite)
        override suspend fun finalizarJornada(id: String, horaFin: String, estado: String) {
            val idx = items.indexOfFirst { it.id == id }
            if (idx >= 0) items[idx] = items[idx].copy(horaFin = horaFin, estado = estado, sincronizado = false)
        }
        override suspend fun marcarSincronizada(id: String) {
            val idx = items.indexOfFirst { it.id == id }
            if (idx >= 0) items[idx] = items[idx].copy(sincronizado = true)
        }
        override suspend fun deleteById(id: String) { items.removeAll { it.id == id } }
    }

    @Test
    fun `calculateTotalDistanceKm ignora puntos invalidos y calcula distancia con 2 decimales`() {
        val points = listOf(
            UbicacionGpsEntity("p0", "s1", 0.0, 0.0, null, 5f, null, 1000L), // inválido
            UbicacionGpsEntity("p1", "s1", -0.180653, -78.467834, null, 5f, null, 2000L),
            UbicacionGpsEntity("p2", "s1", -0.190653, -78.467834, null, 5f, null, 3000L) // ~1.11 km al sur
        )
        val distanceKm = SyncRepositoryImpl.calculateTotalDistanceKm(points)
        assertEquals(1.11, distanceKm, 0.02)
    }

    @Test
    fun `syncViaPostgrestRls usa merge-duplicates para actividades_comerciales y envia campos completos en cierre offline`() = runBlocking {
        val ubicacionDao = InMemoryUbicacionDao()
        val visitaDao = InMemoryVisitaDao()
        val auditoriaDao = InMemoryAuditoriaDao()
        val jornadaDao = InMemoryJornadaDao()

        val shiftId = "shift-offline-closed-1"
        jornadaDao.insert(
            JornadaEntity(
                id = shiftId,
                vendedorId = "seller-001",
                fecha = "2026-12-01",
                horaInicio = "08:00:00",
                horaFin = "17:00:00",
                estado = JornadaEntity.ESTADO_FINALIZADA,
                sincronizado = false
            )
        )
        ubicacionDao.insert(UbicacionGpsEntity("pt-1", shiftId, -0.180653, -78.467834, null, 5f, null, 1000L, false))
        ubicacionDao.insert(UbicacionGpsEntity("pt-2", shiftId, -0.190653, -78.467834, null, 5f, null, 2000L, false))
        visitaDao.insert(
            VisitaEntity(
                id = "vis-1",
                jornadaId = shiftId,
                clienteId = "cli-1",
                vendedorId = "seller-001",
                checkInTime = 1500L,
                checkOutTime = 1800L,
                checkInLat = -0.185,
                checkInLng = -78.467,
                checkOutLat = -0.185,
                checkOutLng = -78.467,
                distanciaClienteMetros = 12f,
                estado = VisitaEntity.ESTADO_VERIFICADA,
                observaciones = "Entrega confirmada",
                acuerdosJson = """{"total_amount":45.0}""",
                sincronizado = false
            )
        )

        val transport = FakeHttpTransport { url, _, _ ->
            if (url.contains("/functions/v1/sync-jornada")) {
                HttpResponse(404, "NOT_FOUND")
            } else {
                HttpResponse(201, "")
            }
        }

        val repo = SyncRepositoryImpl(
            ubicacionDao = ubicacionDao,
            visitaDao = visitaDao,
            auditoriaDao = auditoriaDao,
            jornadaDao = jornadaDao,
            authRepository = FakeAuthRepository(),
            secretKeyProvider = { "TEST_SECRET_KEY".toByteArray() },
            httpTransport = transport,
            ioDispatcher = Dispatchers.Unconfined
        )

        val result = repo.syncPendingBatch(100)
        assertTrue(result.isSuccess)

        val shiftReq = transport.requests.first { it.url.contains("/rest/v1/jornadas_laborales") }
        assertEquals("resolution=merge-duplicates,return=minimal", shiftReq.headers["Prefer"])
        val shiftJson = Json.parseToJsonElement(shiftReq.body).jsonObject
        assertEquals("org-001", shiftJson["organizacion_id"]?.jsonPrimitive?.content)
        assertEquals("seller-001", shiftJson["vendedor_id"]?.jsonPrimitive?.content)
        assertEquals("CLOSED", shiftJson["estado"]?.jsonPrimitive?.content)
        assertTrue(shiftJson.containsKey("fecha_inicio"))
        assertTrue(shiftJson.containsKey("ubicacion_inicio"))
        assertTrue(shiftJson.containsKey("bateria_inicio"))
        assertTrue(shiftJson.containsKey("bateria_fin"))
        assertTrue(shiftJson.containsKey("fecha_fin"))
        assertTrue(shiftJson.containsKey("ubicacion_fin"))
        assertEquals(1.11, shiftJson["distancia_total_km"]!!.jsonPrimitive.double, 0.02)

        val visitReq = transport.requests.first { it.url.contains("/rest/v1/actividades_comerciales") }
        assertEquals("resolution=merge-duplicates,return=minimal", visitReq.headers["Prefer"])
        assertTrue(visitReq.body.contains("Entrega confirmada"))
        assertTrue(visitReq.body.contains("\"total_amount\":45.0"))
    }

    @Test
    fun `syncViaPostgrestRls envia mismas claves en lotes mixtos de visitas con y sin acuerdosJson`() = runBlocking {
        val ubicacionDao = InMemoryUbicacionDao()
        val visitaDao = InMemoryVisitaDao()
        val auditoriaDao = InMemoryAuditoriaDao()
        val jornadaDao = InMemoryJornadaDao()

        val shiftId = "shift-mixed-visits-1"
        jornadaDao.insert(
            JornadaEntity(
                id = shiftId,
                vendedorId = "seller-001",
                fecha = "2026-12-01",
                horaInicio = "08:00:00",
                horaFin = null,
                estado = JornadaEntity.ESTADO_EN_CURSO,
                sincronizado = false
            )
        )
        visitaDao.insert(
            VisitaEntity(
                id = "vis-checkin-only",
                jornadaId = shiftId,
                clienteId = "cli-1",
                vendedorId = "seller-001",
                checkInTime = 1500L,
                checkOutTime = null,
                checkInLat = -0.185,
                checkInLng = -78.467,
                checkOutLat = null,
                checkOutLng = null,
                distanciaClienteMetros = 8f,
                estado = VisitaEntity.ESTADO_VERIFICADA,
                observaciones = null,
                acuerdosJson = null,
                sincronizado = false
            )
        )
        visitaDao.insert(
            VisitaEntity(
                id = "vis-checkout-complete",
                jornadaId = shiftId,
                clienteId = "cli-2",
                vendedorId = "seller-001",
                checkInTime = 2000L,
                checkOutTime = 2600L,
                checkInLat = -0.186,
                checkInLng = -78.468,
                checkOutLat = -0.186,
                checkOutLng = -78.468,
                distanciaClienteMetros = 10f,
                estado = VisitaEntity.ESTADO_VERIFICADA,
                observaciones = "Pedido registrado",
                acuerdosJson = """{"total_amount":120.5}""",
                sincronizado = false
            )
        )

        val transport = FakeHttpTransport { url, _, _ ->
            if (url.contains("/functions/v1/sync-jornada")) {
                HttpResponse(404, "NOT_FOUND")
            } else {
                HttpResponse(201, "")
            }
        }

        val repo = SyncRepositoryImpl(
            ubicacionDao = ubicacionDao,
            visitaDao = visitaDao,
            auditoriaDao = auditoriaDao,
            jornadaDao = jornadaDao,
            authRepository = FakeAuthRepository(),
            secretKeyProvider = { "TEST_SECRET_KEY".toByteArray() },
            httpTransport = transport,
            ioDispatcher = Dispatchers.Unconfined
        )

        val result = repo.syncPendingBatch(100)
        assertTrue(result.isSuccess)

        val visitReq = transport.requests.first { it.url.contains("/rest/v1/actividades_comerciales") }
        val visitArray = Json.parseToJsonElement(visitReq.body).jsonArray
        assertEquals(2, visitArray.size)

        val firstKeys = visitArray[0].jsonObject.keys
        val secondKeys = visitArray[1].jsonObject.keys
        assertEquals(secondKeys, firstKeys)
        assertTrue(firstKeys.contains("precios_pactados_compromisos"))
        assertEquals(JsonNull, visitArray[0].jsonObject["precios_pactados_compromisos"])
        assertEquals(120.5, visitArray[1].jsonObject["precios_pactados_compromisos"]!!.jsonObject["total_amount"]!!.jsonPrimitive.double, 0.01)
    }
}
