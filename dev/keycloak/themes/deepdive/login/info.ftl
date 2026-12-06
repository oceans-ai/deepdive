<#-- Keycloak's information pages (the step before an email's actions; "account updated"; "email verified"), with their
     way on as a button. -->
<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false; section>
    <#if section = "header">
        <#if messageHeader??>${kcSanitize(msg("${messageHeader}"))?no_esc}<#else>${message.summary}</#if>
    <#elseif section = "form">
    <div id="kc-info-message">
        <#if requiredActions??>
            <p class="instruction">${msg("actionsLead")}</p>
            <ul class="dd-actions"><#list requiredActions as a><li>${kcSanitize(msg("requiredActionStep.${a}"))?no_esc}</li></#list></ul>
        <#elseif messageHeader??>
            <p class="instruction">${message.summary}</p>
        </#if>
        <#if !skipLink??>
            <#if pageRedirectUri?has_content>
                <a class="${properties.kcButtonClass!} ${properties.kcButtonPrimaryClass!} ${properties.kcButtonBlockClass!}" id="dd-continue" href="${pageRedirectUri}">${msg("continueToApp")}</a>
            <#elseif actionUri?has_content>
                <a class="${properties.kcButtonClass!} ${properties.kcButtonPrimaryClass!} ${properties.kcButtonBlockClass!}" id="dd-continue" href="${actionUri}">${msg("doContinue")}</a>
            <#elseif (client.baseUrl)?has_content>
                <a class="${properties.kcButtonClass!} ${properties.kcButtonPrimaryClass!} ${properties.kcButtonBlockClass!}" id="dd-continue" href="${client.baseUrl}">${msg("continueToApp")}</a>
            </#if>
        </#if>
    </div>
    </#if>
</@layout.registrationLayout>
