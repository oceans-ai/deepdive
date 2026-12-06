# Sign-in for an installation: Keycloak with the platform's invitation plugin and look (dev/keycloak, the compose
# context), built for Postgres, behind the installation's address at /sign-in, in production mode (start --optimized).
FROM maven:3.9.9-eclipse-temurin-17 AS plugin
WORKDIR /src
COPY invitation/pom.xml .
RUN mvn -q -B dependency:go-offline
COPY invitation/src src
RUN mvn -q -B package

FROM quay.io/keycloak/keycloak:26.8.2 AS build
COPY --from=plugin /src/target/invitation.jar /opt/keycloak/providers/
COPY themes/deepdive /opt/keycloak/themes/deepdive
ENV KC_DB=postgres KC_HTTP_RELATIVE_PATH=/sign-in KC_HEALTH_ENABLED=true
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.8.2
COPY --from=build /opt/keycloak/ /opt/keycloak/
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized"]
