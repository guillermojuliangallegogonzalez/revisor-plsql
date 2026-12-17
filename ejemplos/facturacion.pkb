CREATE OR REPLACE PACKAGE BODY facturacion IS

  c_iva CONSTANT NUMBER := 0.21;

  PROCEDURE cerrar_mes(p_mes DATE) IS
    v_total     NUMBER;
    v_pendiente NUMBER;
  BEGIN
    FOR f IN (SELECT id, cliente FROM facturas WHERE mes = p_mes) LOOP
      SELECT SUM(importe) INTO v_total FROM lineas WHERE factura = f.id;

      UPDATE facturas
         SET total = v_total * (1 + c_iva), pagada_en = NULL
       WHERE id = f.id;
      COMMIT;
    END LOOP;
  EXCEPTION
    WHEN OTHERS THEN
      DBMS_OUTPUT.PUT_LINE('No se ha podido cerrar el mes');
  END cerrar_mes;

  PROCEDURE anular(id NUMBER) IS
  BEGIN
    UPDATE facturas SET anulada = 'S' WHERE id = id AND pagada_en <> NULL;
  END anular;

  FUNCTION contar(p_estado VARCHAR2, p_tabla VARCHAR2 DEFAULT 'facturas') RETURN NUMBER IS
    v_sql   VARCHAR2(4000);
    v_total NUMBER;
  BEGIN
    v_sql := 'SELECT COUNT(*) FROM ' || DBMS_ASSERT.SIMPLE_SQL_NAME(p_tabla);
    v_sql := v_sql || ' WHERE estado = ''' || p_estado || '''';
    EXECUTE IMMEDIATE v_sql INTO v_total;
    RETURN v_total;
    DBMS_OUTPUT.PUT_LINE(v_sql);
  END contar;

END facturacion;
/
