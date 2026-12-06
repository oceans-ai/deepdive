<#-- Accepting the terms (Keycloak's terms step, at a first sign-in): the terms themselves are the app's own page. -->
<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false; section>
    <#if section = "header">
        ${msg("termsTitle")}
    <#elseif section = "form">
        <div id="kc-terms-text" class="dd-terms">
            <p>${msg("termsLead")}</p>
            <#if client?? && client.baseUrl?has_content>
                <p><a href="${client.baseUrl?remove_ending("/")}/terms" target="_blank" rel="noopener">${msg("termsRead")}</a></p>
                <p><a href="${client.baseUrl?remove_ending("/")}/privacy" target="_blank" rel="noopener">${msg("privacyRead")}</a></p>
            </#if>
        </div>
        <form class="dd-form" action="${url.loginAction}" method="POST">
            <div class="dd-buttons">
                <input class="${properties.kcButtonClass!} ${properties.kcButtonPrimaryClass!} ${properties.kcButtonBlockClass!}" name="accept" id="kc-accept" type="submit" value="${msg("doAccept")}"/>
                <input class="${properties.kcButtonClass!} ${properties.kcButtonDefaultClass!} ${properties.kcButtonBlockClass!}" name="cancel" id="kc-decline" type="submit" value="${msg("doDecline")}"/>
            </div>
        </form>
    </#if>
</@layout.registrationLayout>
