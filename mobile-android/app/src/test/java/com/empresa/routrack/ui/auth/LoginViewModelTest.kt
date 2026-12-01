package com.empresa.routrack.ui.auth

import com.empresa.routrack.data.repository.AuthRepository
import com.empresa.routrack.data.repository.UserProfile
import com.empresa.routrack.data.repository.UserRole
import com.empresa.routrack.data.repository.UserSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LoginViewModelTest {

    private val testDispatcher = StandardTestDispatcher()

    private class FakeAuthRepository : AuthRepository {
        override suspend fun login(email: String, password: String): Result<UserProfile> =
            Result.success(
                UserProfile(
                    id = "user-1",
                    organizacionId = "org-1",
                    rol = "VENDEDOR",
                    nombreCompleto = "Vendedor Prueba",
                    email = email
                )
            )

        override suspend fun logout(): Result<Unit> = Result.success(Unit)
        override suspend fun getCurrentSession(): UserSession =
            UserSession("user-1", "vendedor@test.ec", "jwt-token", UserRole.VENDEDOR)
        override suspend fun getUserProfile(userId: String): Result<UserProfile?> = Result.success(null)
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    @Test
    fun `resetSessionState restablece uiState a Idle y limpia password`() {
        val vm = LoginViewModel(authRepository = FakeAuthRepository())
        vm.onEmailChanged("vendedor@test.ec")
        vm.onPasswordChanged("Secreto123!")

        assertEquals("Secreto123!", vm.password.value)

        vm.resetSessionState()

        assertTrue(vm.uiState.value is LoginUiState.Idle)
        assertEquals("", vm.password.value)
        assertEquals("vendedor@test.ec", vm.email.value)
    }
}
