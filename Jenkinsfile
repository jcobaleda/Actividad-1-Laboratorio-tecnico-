// Pipeline de Entrega Continua (CD) – Jenkins declarativo
// Flujo: clonar -> probar -> SAST (SonarQube) -> SCA (Snyk) -> construir imagen
//        -> escanear imagen (Trivy + Snyk Container) -> publicar en Docker Hub
//        -> desplegar en Kubernetes -> registrar monitoreo (Prometheus/Grafana).
//
// Requisitos en Jenkins (jenkins/docker-compose.yml los deja listos salvo las credenciales):
//   - Plugins: ver jenkins/plugins.txt
//   - Credencial "dockerhub-credentials" (Username with password / access token)
//   - Credencial "sonar-token"  (Secret text) – token de SonarQube
//   - Credencial "snyk-token"   (Secret text) – token de app.snyk.io (solo si RUN_SNYK = true)
//   - Credencial "kubeconfig"   (Secret file) – solo si DEPLOY = true
//   - Docker y kubectl disponibles en el agente

pipeline {
    agent any

    parameters {
        string(name: 'DOCKERHUB_USER', defaultValue: 'jcobaleda', description: 'Usuario/organización en Docker Hub')
        string(name: 'BRANCH', defaultValue: 'main', description: 'Rama a desplegar')
        string(name: 'SONAR_HOST_URL', defaultValue: 'http://sonarqube:9000', description: 'URL de SonarQube vista desde el agente')
        booleanParam(name: 'RUN_SNYK', defaultValue: true, description: 'Ejecutar los análisis de Snyk (requiere la credencial "snyk-token")')
        booleanParam(name: 'SECURITY_GATES', defaultValue: true, description: 'Bloquear si el Quality Gate falla o hay vulnerabilidades HIGH/CRITICAL')
        booleanParam(name: 'DEPLOY', defaultValue: false, description: 'Desplegar en Kubernetes tras publicar la imagen')
        string(name: 'K8S_NAMESPACE', defaultValue: 'devops-lab', description: 'Namespace destino')
    }

    environment {
        REPO_URL   = 'https://github.com/jcobaleda/Actividad-1-Laboratorio-tecnico-.git'
        IMAGE_NAME = "${params.DOCKERHUB_USER}/devops-tasks-app"
    }

    options {
        timestamps()
        timeout(time: 45, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '10'))
        disableConcurrentBuilds()
    }

    stages {
        stage('1. Clonar repositorio') {
            steps {
                git branch: params.BRANCH, url: env.REPO_URL
                script {
                    env.GIT_SHORT = sh(script: 'git rev-parse --short HEAD', returnStdout: true).trim()
                    env.IMAGE_TAG = "${env.BUILD_NUMBER}-${env.GIT_SHORT}"
                }
                echo "Commit: ${env.GIT_SHORT} | Tag de imagen: ${env.IMAGE_TAG}"
            }
        }

        stage('2. Verificar (lint + tests)') {
            // Se re-ejecutan las pruebas para no publicar nunca una imagen que no pase CI.
            // La cobertura (coverage/lcov.info) la consume SonarQube en el stage siguiente.
            // El contenedor corre con el uid/gid de Jenkins para que cleanWs pueda borrar
            // lo que genera (node_modules, coverage).
            steps {
                sh '''
                  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/app -w /app node:22-alpine \
                    sh -c "npm ci && npm run lint && npm run test:coverage"
                '''
            }
        }

        stage('3. Seguridad del código') {
            parallel {
                stage('3a. SAST – SonarQube') {
                    steps {
                        withCredentials([string(credentialsId: 'sonar-token', variable: 'SONAR_TOKEN')]) {
                            // --network host: el contenedor usa la red del daemon Docker,
                            // que resuelve el nombre "sonarqube" del docker-compose.
                            // sonar.qualitygate.wait hace fallar el stage si el Quality Gate no pasa.
                            sh """
                              docker run --rm --network host \
                                -e SONAR_HOST_URL='${params.SONAR_HOST_URL}' -e SONAR_TOKEN \
                                -v "\$PWD":/usr/src sonarsource/sonar-scanner-cli:latest \
                                -Dsonar.projectVersion=${env.IMAGE_TAG} \
                                -Dsonar.qualitygate.wait=${params.SECURITY_GATES} \
                                -Dsonar.qualitygate.timeout=300
                            """
                        }
                    }
                }
                stage('3b. SCA – Snyk dependencias') {
                    when { expression { return params.RUN_SNYK } }
                    steps {
                        withCredentials([string(credentialsId: 'snyk-token', variable: 'SNYK_TOKEN')]) {
                            script {
                                // Reporte completo (todas las severidades) para el informe de seguridad
                                sh '''
                                  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e SNYK_TOKEN \
                                    -v "$PWD":/project -w /project snyk/snyk:node \
                                    snyk test --dev --json-file-output=snyk-deps.json || true
                                '''
                                // Gate: dependencias de producción con severidad HIGH o CRITICAL
                                int rc = sh(returnStatus: true, script: '''
                                  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e SNYK_TOKEN \
                                    -v "$PWD":/project -w /project snyk/snyk:node \
                                    snyk test --severity-threshold=high
                                ''')
                                if (rc == 1 && params.SECURITY_GATES) {
                                    error('Snyk encontró vulnerabilidades HIGH/CRITICAL en dependencias de producción')
                                } else if (rc > 1) {
                                    unstable("Snyk no pudo completar el análisis (código ${rc})")
                                }
                            }
                        }
                    }
                }
            }
        }

        stage('4. Construir imagen Docker') {
            steps {
                sh """
                  docker build \
                    --build-arg APP_VERSION=${env.IMAGE_TAG} \
                    -t ${env.IMAGE_NAME}:${env.IMAGE_TAG} \
                    -t ${env.IMAGE_NAME}:latest .
                """
            }
        }

        stage('5. Escanear imagen') {
            parallel {
                stage('5a. Trivy') {
                    steps {
                        // Bloquea solo ante CVEs CRITICAL que ya tengan parche disponible.
                        sh """
                          docker run --rm -v /var/run/docker.sock:/var/run/docker.sock \
                            -v "\$PWD":/out aquasec/trivy:latest image \
                            --format json --output /out/trivy-image.json \
                            --severity HIGH,CRITICAL ${env.IMAGE_NAME}:${env.IMAGE_TAG}
                          docker run --rm -v /var/run/docker.sock:/var/run/docker.sock \
                            aquasec/trivy:latest image --severity CRITICAL --ignore-unfixed \
                            --exit-code ${params.SECURITY_GATES ? 1 : 0} ${env.IMAGE_NAME}:${env.IMAGE_TAG}
                        """
                    }
                }
                stage('5b. Snyk Container') {
                    when { expression { return params.RUN_SNYK } }
                    steps {
                        withCredentials([string(credentialsId: 'snyk-token', variable: 'SNYK_TOKEN')]) {
                            // Informativo: los gates de la imagen los aplica Trivy.
                            sh """
                              docker run --rm -e SNYK_TOKEN -v /var/run/docker.sock:/var/run/docker.sock \
                                -v "\$PWD":/project -w /project snyk/snyk:docker \
                                snyk container test ${env.IMAGE_NAME}:${env.IMAGE_TAG} --file=Dockerfile \
                                --json-file-output=snyk-container.json || true
                            """
                        }
                    }
                }
            }
        }

        stage('6. Publicar imagen en Docker Hub') {
            steps {
                withCredentials([usernamePassword(credentialsId: 'dockerhub-credentials',
                                                  usernameVariable: 'DH_USER',
                                                  passwordVariable: 'DH_TOKEN')]) {
                    sh '''
                      echo "$DH_TOKEN" | docker login -u "$DH_USER" --password-stdin
                      docker push ${IMAGE_NAME}:${IMAGE_TAG}
                      docker push ${IMAGE_NAME}:latest
                    '''
                }
            }
        }

        stage('7. Desplegar en Kubernetes') {
            when { expression { return params.DEPLOY } }
            steps {
                // Funciona contra cualquier clúster (kind, minikube, Docker Desktop, EKS, AKS, GKE...)
                // porque solo depende del kubeconfig inyectado.
                withCredentials([file(credentialsId: 'kubeconfig', variable: 'KUBECONFIG')]) {
                    sh """
                      kubectl apply -f k8s/namespace.yaml
                      sed "s|IMAGE_PLACEHOLDER|${env.IMAGE_NAME}:${env.IMAGE_TAG}|g" k8s/deployment.yaml \
                        | kubectl apply -n ${params.K8S_NAMESPACE} -f -
                      kubectl apply -n ${params.K8S_NAMESPACE} -f k8s/service.yaml
                      kubectl rollout status deployment/devops-tasks-app -n ${params.K8S_NAMESPACE} --timeout=180s
                    """
                }
            }
        }

        stage('8. Registrar monitoreo') {
            when { expression { return params.DEPLOY } }
            steps {
                withCredentials([file(credentialsId: 'kubeconfig', variable: 'KUBECONFIG')]) {
                    script {
                        // ServiceMonitor, alertas y dashboard solo si Prometheus Operator está instalado
                        int hasCrd = sh(returnStatus: true,
                                        script: 'kubectl get crd servicemonitors.monitoring.coreos.com >/dev/null 2>&1')
                        if (hasCrd == 0) {
                            sh 'kubectl apply -k k8s/monitoring'
                        } else {
                            unstable('kube-prometheus-stack no está instalado: se omite el registro de monitoreo')
                        }
                    }
                }
            }
        }
    }

    post {
        always {
            archiveArtifacts artifacts: 'snyk-*.json,trivy-*.json,.scannerwork/report-task.txt',
                             allowEmptyArchive: true, fingerprint: true
            sh 'docker logout || true'
            sh "docker rmi ${env.IMAGE_NAME}:${env.IMAGE_TAG} ${env.IMAGE_NAME}:latest || true"
            cleanWs()
        }
        success {
            echo "Imagen publicada: ${env.IMAGE_NAME}:${env.IMAGE_TAG}"
        }
        failure {
            echo 'El pipeline falló. Revisar el log del stage marcado en rojo.'
        }
    }
}
