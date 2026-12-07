// Configuración automática de Jenkins para el laboratorio (se ejecuta en cada arranque).
//
// Lee archivos de /run/lab-secrets (montado desde jenkins/secrets/, fuera de git) y:
//   1. Crea/actualiza el usuario "admin" y omite el asistente de instalación.
//   2. Crea/actualiza las credenciales que usa el Jenkinsfile.
//   3. Crea el job "actividad-1-cd" (Pipeline from SCM → Jenkinsfile de la rama main).
//
// Archivos reconocidos (todos opcionales):
//   admin-password      contraseña del usuario admin de Jenkins
//   sonar-token         -> credencial "sonar-token"      (Secret text)
//   snyk-token          -> credencial "snyk-token"       (Secret text)
//   dockerhub-user      \
//   dockerhub-token     -> credencial "dockerhub-credentials" (Username with password)
//   kubeconfig          -> credencial "kubeconfig"       (Secret file)
//   repo-url            URL del repositorio para el job (por defecto el del proyecto)
import jenkins.model.Jenkins
import jenkins.install.InstallState
import hudson.security.HudsonPrivateSecurityRealm
import hudson.security.FullControlOnceLoggedInAuthorizationStrategy
import hudson.util.Secret
import com.cloudbees.plugins.credentials.CredentialsScope
import com.cloudbees.plugins.credentials.SecretBytes
import com.cloudbees.plugins.credentials.SystemCredentialsProvider
import com.cloudbees.plugins.credentials.domains.Domain
import com.cloudbees.plugins.credentials.impl.UsernamePasswordCredentialsImpl
import org.jenkinsci.plugins.plaincredentials.impl.StringCredentialsImpl
import org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl
import org.jenkinsci.plugins.workflow.job.WorkflowJob
import org.jenkinsci.plugins.workflow.cps.CpsScmFlowDefinition
import hudson.plugins.git.GitSCM
import hudson.plugins.git.BranchSpec

def log = { msg -> println("[lab-setup] ${msg}") }
def dir = new File('/run/lab-secrets')
def read = { String name ->
    def f = new File(dir, name)
    f.isFile() && f.text.trim() ? f.text.trim() : null
}
def jenkins = Jenkins.get()

// 1. Usuario admin y asistente de instalación
def adminPassword = read('admin-password')
if (adminPassword) {
    def realm = jenkins.securityRealm instanceof HudsonPrivateSecurityRealm ?
            jenkins.securityRealm : new HudsonPrivateSecurityRealm(false)
    def user = realm.getUser('admin') ?: realm.createAccount('admin', adminPassword)
    user.addProperty(HudsonPrivateSecurityRealm.Details.fromPlainPassword(adminPassword))
    jenkins.securityRealm = realm
    def strategy = new FullControlOnceLoggedInAuthorizationStrategy()
    strategy.allowAnonymousRead = false
    jenkins.authorizationStrategy = strategy
    jenkins.installState = InstallState.INITIAL_SETUP_COMPLETED
    log('usuario admin configurado')
}

// 2. Credenciales
def store = SystemCredentialsProvider.instance.store
def upsert = { cred ->
    def existing = SystemCredentialsProvider.instance.credentials.find { it.id == cred.id }
    if (existing) store.updateCredentials(Domain.global(), existing, cred)
    else store.addCredentials(Domain.global(), cred)
    log("credencial ${cred.id} lista")
}
def G = CredentialsScope.GLOBAL

['sonar-token': 'Token de análisis de SonarQube',
 'snyk-token' : 'Token de la API de Snyk'].each { id, desc ->
    def value = read(id)
    if (value) upsert(new StringCredentialsImpl(G, id, desc, Secret.fromString(value)))
}

def dhUser = read('dockerhub-user')
def dhToken = read('dockerhub-token')
if (dhUser && dhToken) {
    upsert(new UsernamePasswordCredentialsImpl(G, 'dockerhub-credentials',
            'Docker Hub (access token)', dhUser, dhToken))
}

def kubeconfig = new File(dir, 'kubeconfig')
if (kubeconfig.isFile()) {
    upsert(new FileCredentialsImpl(G, 'kubeconfig', 'kubeconfig del clúster kind (red interna)',
            'kubeconfig', SecretBytes.fromBytes(kubeconfig.bytes)))
}

// 3. Job del pipeline CD
def jobName = 'actividad-1-cd'
def repoUrl = read('repo-url') ?: 'https://github.com/jcobaleda/Actividad-1-Laboratorio-tecnico-.git'
def job = jenkins.getItem(jobName) ?: jenkins.createProject(WorkflowJob, jobName)
def scm = new GitSCM(GitSCM.createRepoList(repoUrl, null), [new BranchSpec('*/main')], null, null, [])
def definition = new CpsScmFlowDefinition(scm, 'Jenkinsfile')
definition.lightweight = true
job.definition = definition
job.description = 'CD de la Actividad 1: tests → SonarQube ∥ Snyk → imagen → Trivy ∥ Snyk Container → Docker Hub → Kubernetes → monitoreo'
job.save()
log("job ${jobName} -> ${repoUrl} (main)")

jenkins.save()
