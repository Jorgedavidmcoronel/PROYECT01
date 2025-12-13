/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 */

define(['N/ui/serverWidget', 'N/query'], function(serverWidget, query) {

    function onRequest(context) {
        if (context.request.method === 'GET') {
            // SuiteQL query to get the last 5 Sales Orders
            var sql = "SELECT id, tranid, entity, trandate FROM transaction WHERE type = 'SalesOrd' ORDER BY trandate DESC FETCH FIRST 5 ROWS ONLY";
            
            // Execute the query
            var results = query.runSuiteQL({
                query: sql
            }).asMappedResults();
            
            // Set response content type to JSON
            context.response.setHeader({
                name: 'Content-Type',
                value: 'application/json'
            });
            
            // Write the results as JSON
            context.response.write(JSON.stringify(results));
        }
    }

    return {
        onRequest: onRequest
    };
});