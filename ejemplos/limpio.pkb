CREATE OR REPLACE PACKAGE BODY facturacion IS

  c_iva CONSTANT NUMBER := 0.21;

  -- Una sola sentencia: o se cierra el mes entero, o no se cierra nada.
  -- Confirmar es cosa de quien llama.
  PROCEDURE cerrar_mes(p_mes DATE) IS
  BEGIN
    MERGE INTO facturas f
    USING (SELECT factura, SUM(importe) AS importe FROM lineas GROUP BY factura) l
    ON (f.id = l.factura)
    WHEN MATCHED THEN
      UPDATE SET f.total = l.importe * (1 + c_iva), f.pagada_en = NULL
      WHERE f.mes = p_mes;
  END cerrar_mes;

  PROCEDURE anular(p_id NUMBER) IS
  BEGIN
    UPDATE facturas SET anulada = 'S' WHERE id = p_id AND pagada_en IS NOT NULL;
  END anular;

  FUNCTION contar(p_estado VARCHAR2, p_tabla VARCHAR2 DEFAULT 'facturas') RETURN NUMBER IS
    v_sql   VARCHAR2(4000);
    v_total NUMBER;
  BEGIN
    v_sql := 'SELECT COUNT(*) FROM ' || DBMS_ASSERT.SIMPLE_SQL_NAME(p_tabla) || ' WHERE estado = :estado';
    EXECUTE IMMEDIATE v_sql INTO v_total USING p_estado;
    RETURN v_total;
  END contar;

END facturacion;
/
