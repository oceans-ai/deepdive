# Keycloak with the platform's plugin and theme (dev/keycloak/README.md): invitation signs invited newcomers in with their
# invitation's ticket; themes/deepdive is the sign-in pages' look. The same image serves production (deploy settings: KC_*).
FROM maven:3.9.9-eclipse-temurin-17 AS build
WORKDIR /src
COPY invitation/pom.xml .
RUN mvn -q -B dependency:go-offline
COPY invitation/src src
RUN mvn -q -B package

FROM quay.io/keycloak/keycloak:26.8.2
COPY --from=build /src/target/invitation.jar /opt/keycloak/providers/
COPY themes/deepdive /opt/keycloak/themes/deepdive
